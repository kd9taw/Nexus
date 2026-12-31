! FT1 - 4-CPM turbo equalization mode for WSJT-X
! Copyright (C) 2026 KD9TAW <kd9taw@protonmail.com>
!
! This file is part of WSJT-X.
!
! WSJT-X is free software: you can redistribute it and/or modify
! it under the terms of the GNU General Public License as published by
! the Free Software Foundation, version 3 of the License.
!
! WSJT-X is distributed in the hope that it will be useful,
! but WITHOUT ANY WARRANTY; without even the implied warranty of
! MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
! GNU General Public License for more details.
!
! You should have received a copy of the GNU General Public License
! along with WSJT-X. If not, see <https://www.gnu.org/licenses/>.
!
subroutine ft1_demod_bcjr(cd, npts, snr_est, rv, llr_out)
!
! Single-pass BCJR demodulator for HARQ retransmissions (RV1/RV2).
!
! Unlike turbo_decode_ft1, this performs NO turbo iteration (no LDPC feedback).
! RV1/RV2 transmit 174 bits that don't form a valid LDPC(174,91) codeword,
! so LDPC-based turbo feedback would be wrong. A single BCJR pass with zero
! a-priori gives clean channel LLRs suitable for HARQ combining.
!
! Pipeline:
!   1. Phase estimation from RV-specific Costas arrays
!   2. Phase-compensate signal
!   3. Compute branch metrics (matched filter correlations)
!   4. Force sync metrics at known positions
!   5. Single BCJR pass with zero a-priori
!   6. Deinterleave extrinsic LLRs to code-bit order
!
! Input:
!   cd(npts)    - complex downsampled baseband signal (~8 samp/sym)
!   npts        - number of samples
!   snr_est     - SNR estimate (dB, 2500 Hz BW)
!   rv          - redundancy version (0, 1, or 2)
!
! Output:
!   llr_out(174) - LLRs in punctured code-bit order (deinterleaved)

  use cpm_trellis_mod
  use matched_filter_bank_mod
  implicit none

  integer, intent(in)  :: npts
  complex, intent(in)  :: cd(npts)
  real, intent(in)     :: snr_est
  integer, intent(in)  :: rv
  real, intent(out)    :: llr_out(174)

! Parameters
  integer, parameter :: NBITS = 174
  integer, parameter :: NDATA = 87
  integer, parameter :: NSYM = 99
  integer, parameter :: NSS = 8

! Local arrays
  real    :: branch_metrics_all(NSTATES, 0:3, NSYM)
  real    :: apriori_llr(NBITS)
  real    :: ext_bcjr(NBITS)

! Frame map
  integer :: is_data(NSYM)
  integer :: data_idx(NSYM)
  integer :: sync_sym(NSYM)
  integer :: icos(4)
  integer :: icos_rv0(4), icos_rv1(4), icos_rv2(4)

! Phase estimation variables
  complex :: cd_rot(npts)
  complex :: corr_sync, phase_sum, best_sum
  complex :: c_ref, c_derot
  real    :: phi(3)
  real    :: best_mag, mag_try, r_align, best_real
  real    :: phase_interp, sym_pos, frac, dphi
  real    :: nsps_down_real, sigma2, snr_linear
  integer :: s_sync, j_sync, k_sync, idx_sync, idx_start_sync
  integer :: s_try, igrp, chan_start(3), k_phase
  integer :: i, n

! Residual phase correction variables
  complex :: corr_dd, corr_persym(NSYM)
  real    :: phase_raw(NSYM), phase_smooth(NSYM), alpha_phase
  integer :: idx_dd, k_dd, n_dd, i_sym

  data icos_rv0/0,2,3,1/
  data icos_rv1/1,3,2,0/
  data icos_rv2/3,0,2,1/

! Select Costas array for this RV
  select case(rv)
  case(0); icos = icos_rv0
  case(1); icos = icos_rv1
  case(2); icos = icos_rv2
  case default; icos = icos_rv0
  end select

! Initialize trellis and matched filters
  call init_cpm_trellis()
  call init_matched_filters(NSS)

! Set up frame map
  is_data = 0
  data_idx = 0
  sync_sym = -1

  sync_sym(1)  = icos(1)
  sync_sym(2)  = icos(2)
  sync_sym(3)  = icos(3)
  sync_sym(4)  = icos(4)

  do i = 5, 47
     is_data(i) = 1
     data_idx(i) = i - 4
  enddo

  sync_sym(48) = icos(1)
  sync_sym(49) = icos(2)
  sync_sym(50) = icos(3)
  sync_sym(51) = icos(4)

  do i = 52, 95
     is_data(i) = 1
     data_idx(i) = i - 8
  enddo

  sync_sym(96) = icos(1)
  sync_sym(97) = icos(2)
  sync_sym(98) = icos(3)
  sync_sym(99) = icos(4)

! Noise variance estimate
  snr_linear = 10.0**(snr_est / 10.0) * (2500.0 / 180.0)
  sigma2 = 1.0 / max(1.0 + snr_linear, 1.0e-6)

! Per-segment phase estimation using three Costas arrays
  nsps_down_real = 8.0
  chan_start = (/0, 47, 95/)

! Group 1: known start state (state 1, theta=0)
  phase_sum = cmplx(0.0, 0.0)
  s_sync = 1
  do j_sync = 1, 4
     idx_start_sync = nint(real(chan_start(1) + j_sync - 1) * &
          nsps_down_real) + 1
     corr_sync = cmplx(0.0, 0.0)
     do k_sync = 1, NSS
        idx_sync = idx_start_sync + k_sync - 1
        if(idx_sync .ge. 1 .and. idx_sync .le. npts) then
           corr_sync = corr_sync + cd(idx_sync) * &
                conjg(mf_bank(k_sync, s_sync, icos(j_sync)))
        endif
     enddo
     phase_sum = phase_sum + corr_sync
     s_sync = next_state(s_sync, icos(j_sync))
  enddo
  phi(1) = atan2(aimag(phase_sum), real(phase_sum))

! Groups 2-3: search correlative states, resolve pi/2 ambiguity
  do igrp = 2, 3
     best_mag = 0.0
     best_sum = cmplx(0.0, 0.0)
     do s_try = 1, 16
        phase_sum = cmplx(0.0, 0.0)
        s_sync = s_try
        do j_sync = 1, 4
           idx_start_sync = nint(real(chan_start(igrp) + j_sync - 1) * &
                nsps_down_real) + 1
           corr_sync = cmplx(0.0, 0.0)
           do k_sync = 1, NSS
              idx_sync = idx_start_sync + k_sync - 1
              if(idx_sync .ge. 1 .and. idx_sync .le. npts) then
                 corr_sync = corr_sync + cd(idx_sync) * &
                      conjg(mf_bank(k_sync, s_sync, icos(j_sync)))
              endif
           enddo
           phase_sum = phase_sum + corr_sync
           s_sync = next_state(s_sync, icos(j_sync))
        enddo
        mag_try = abs(phase_sum)
        if(mag_try .gt. best_mag) then
           best_mag = mag_try
           best_sum = phase_sum
        endif
     enddo

     c_ref = cmplx(cos(phi(igrp-1)), sin(phi(igrp-1)))
     best_real = -1.0e30
     phi(igrp) = phi(igrp-1)
     do k_phase = 0, 3
        select case(k_phase)
           case(0); c_derot = best_sum
           case(1); c_derot = cmplx(aimag(best_sum), -real(best_sum))
           case(2); c_derot = cmplx(-real(best_sum), -aimag(best_sum))
           case(3); c_derot = cmplx(-aimag(best_sum), real(best_sum))
        end select
        r_align = real(c_derot * conjg(c_ref))
        if(r_align .gt. best_real) then
           best_real = r_align
           phi(igrp) = atan2(aimag(c_derot), real(c_derot))
        endif
     enddo
  enddo

! Unwrap phase
  dphi = phi(2) - phi(1)
  if(dphi .gt. 3.14159265) phi(2) = phi(2) - 6.28318530
  if(dphi .lt. -3.14159265) phi(2) = phi(2) + 6.28318530
  dphi = phi(3) - phi(2)
  if(dphi .gt. 3.14159265) phi(3) = phi(3) - 6.28318530
  if(dphi .lt. -3.14159265) phi(3) = phi(3) + 6.28318530

! Piecewise-linear phase interpolation
  do i = 1, npts
     sym_pos = real(i - 1) / nsps_down_real
     if(sym_pos .le. 48.5) then
        frac = (sym_pos - 1.5) / (48.5 - 1.5)
        phase_interp = phi(1) + frac * (phi(2) - phi(1))
     else
        frac = (sym_pos - 48.5) / (96.5 - 48.5)
        phase_interp = phi(2) + frac * (phi(3) - phi(2))
     endif
     cd_rot(i) = cd(i) * cmplx(cos(phase_interp), -sin(phase_interp))
  enddo

! Compute branch metrics
  call compute_branch_metrics_all(cd_rot, npts, NSS, sigma2, &
       branch_metrics_all, NSYM, 0)

! Force sync positions
  do n = 1, NSYM
     if(is_data(n) .eq. 0 .and. sync_sym(n) .ge. 0) then
        call force_sync_metrics(branch_metrics_all(:,:,n), sync_sym(n))
     endif
  enddo

! First BCJR pass with zero a-priori
  apriori_llr = 0.0
  call bcjr_cpm(branch_metrics_all, apriori_llr, ext_bcjr, &
       NSYM, NDATA, is_data, data_idx)

! ================================================================
! Residual phase correction: use soft decisions from first BCJR to
! estimate per-symbol residual phase, correct cd_rot, re-run BCJR.
! This "demod-correct-demod" pattern improves LLR quality under fading.
! ================================================================

  ! Per-symbol residual phase from cd_rot correlations
  do n = 1, NSYM
     idx_dd = nint(real(n - 1) * nsps_down_real) + 1
     best_mag = 0.0
     corr_persym(n) = cmplx(0.0, 0.0)
     do s_try = 1, 16    ! theta=0 correlative states only
        do i_sym = 0, 3
           corr_dd = cmplx(0.0, 0.0)
           do k_dd = 1, NSS
              n_dd = idx_dd + k_dd - 1
              if(n_dd .ge. 1 .and. n_dd .le. npts) then
                 corr_dd = corr_dd + cd_rot(n_dd) * &
                      conjg(mf_bank(k_dd, s_try, i_sym))
              endif
           enddo
           mag_try = abs(corr_dd)
           if(mag_try .gt. best_mag) then
              best_mag = mag_try
              corr_persym(n) = corr_dd
           endif
        enddo
     enddo
  enddo

  ! Extract residual phase with independent pi/2 disambiguation
  do n = 1, NSYM
     phase_raw(n) = atan2(aimag(corr_persym(n)), &
          real(corr_persym(n)))
     phase_raw(n) = phase_raw(n) - &
          nint(phase_raw(n) / 1.5707963) * 1.5707963
  enddo

  ! Adaptive forward-backward exponential smoothing
  if(snr_est .gt. -5.0) then
     alpha_phase = 0.6
  else if(snr_est .gt. -12.0) then
     alpha_phase = 0.4
  else
     alpha_phase = 0.25
  endif

  phase_smooth(1) = phase_raw(1)
  do n = 2, NSYM
     phase_smooth(n) = alpha_phase * phase_raw(n) + &
          (1.0 - alpha_phase) * phase_smooth(n-1)
  enddo
  do n = NSYM - 1, 1, -1
     phase_smooth(n) = 0.5 * phase_smooth(n) + &
          0.5 * (alpha_phase * phase_raw(n) + &
          (1.0 - alpha_phase) * phase_smooth(n+1))
  enddo

  ! Apply residual correction to cd_rot
  do i = 1, npts
     sym_pos = real(i - 1) / nsps_down_real
     n = int(sym_pos) + 1
     if(n .lt. 1) n = 1
     if(n .ge. NSYM) then
        phase_interp = phase_smooth(NSYM)
     else
        frac = sym_pos - real(n - 1)
        phase_interp = phase_smooth(n) + &
             frac * (phase_smooth(n+1) - phase_smooth(n))
     endif
     cd_rot(i) = cd_rot(i) * &
          cmplx(cos(phase_interp), -sin(phase_interp))
  enddo

  ! Recompute branch metrics with corrected phase
  call compute_branch_metrics_all(cd_rot, npts, NSS, sigma2, &
       branch_metrics_all, NSYM, 0)

  ! Re-apply sync forcing
  do n = 1, NSYM
     if(is_data(n) .eq. 0 .and. sync_sym(n) .ge. 0) then
        call force_sync_metrics(branch_metrics_all(:,:,n), sync_sym(n))
     endif
  enddo

  ! Second BCJR pass with corrected branch metrics
  call bcjr_cpm(branch_metrics_all, apriori_llr, ext_bcjr, &
       NSYM, NDATA, is_data, data_idx)

! Deinterleave to LDPC code-bit order
  call ft1_interleave_real(ext_bcjr, llr_out, -1)

  return
end subroutine ft1_demod_bcjr


subroutine ft1_bm_prep(cd, npts, snr_est, rv, bm_out, is_data, data_idx)
!
! Branch-metric preparation for joint turbo HARQ combining.
!
! Factors out the phase-estimation + demod-correct-demod front end of
! ft1_demod_bcjr, returning the *final* (residual-phase-corrected, sync-forced)
! CPM branch metrics and the frame map, WITHOUT running BCJR. A joint-turbo
! caller can then run bcjr_cpm(bm_out, apriori, ...) repeatedly with evolving
! a-priori across outer iterations, paying the (expensive) phase estimation
! only once per received frame.
!
! Equivalence: ft1_bm_prep(...) followed by a single
!   call bcjr_cpm(bm_out, 0.0, ext, 99,87, is_data, data_idx)
!   call ft1_interleave_real(ext, llr_out, -1)
! reproduces ft1_demod_bcjr byte-for-byte (its first BCJR pass is unused — the
! residual-phase estimate is taken from cd_rot correlations, not soft bits).
!
! Input:
!   cd(npts) - complex downsampled baseband (~8 samp/sym); npts samples
!   snr_est  - SNR estimate (dB, 2500 Hz BW)
!   rv       - redundancy version (0,1,2) -> selects Costas variant
! Output:
!   bm_out(NSTATES,0:3,99) - corrected, sync-forced branch metrics
!   is_data(99), data_idx(99) - frame map (data vs sync, payload index)

  use cpm_trellis_mod
  use matched_filter_bank_mod
  implicit none

  integer, intent(in)  :: npts
  complex, intent(in)  :: cd(npts)
  real, intent(in)     :: snr_est
  integer, intent(in)  :: rv
  real, intent(out)    :: bm_out(NSTATES, 0:3, 99)
  integer, intent(out) :: is_data(99)
  integer, intent(out) :: data_idx(99)

  integer, parameter :: NSYM = 99
  integer, parameter :: NSS = 8

  integer :: sync_sym(NSYM)
  integer :: icos(4)
  integer :: icos_rv0(4), icos_rv1(4), icos_rv2(4)

  complex :: cd_rot(npts)
  complex :: corr_sync, phase_sum, best_sum
  complex :: c_ref, c_derot
  real    :: phi(3)
  real    :: best_mag, mag_try, r_align, best_real
  real    :: phase_interp, sym_pos, frac, dphi
  real    :: nsps_down_real, sigma2, snr_linear
  integer :: s_sync, j_sync, k_sync, idx_sync, idx_start_sync
  integer :: s_try, igrp, chan_start(3), k_phase
  integer :: i, n

  complex :: corr_dd, corr_persym(NSYM)
  real    :: phase_raw(NSYM), phase_smooth(NSYM), alpha_phase
  integer :: idx_dd, k_dd, n_dd, i_sym

  data icos_rv0/0,2,3,1/
  data icos_rv1/1,3,2,0/
  data icos_rv2/3,0,2,1/

  select case(rv)
  case(0); icos = icos_rv0
  case(1); icos = icos_rv1
  case(2); icos = icos_rv2
  case default; icos = icos_rv0
  end select

  call init_cpm_trellis()
  call init_matched_filters(NSS)

  is_data = 0
  data_idx = 0
  sync_sym = -1

  sync_sym(1)  = icos(1)
  sync_sym(2)  = icos(2)
  sync_sym(3)  = icos(3)
  sync_sym(4)  = icos(4)
  do i = 5, 47
     is_data(i) = 1
     data_idx(i) = i - 4
  enddo
  sync_sym(48) = icos(1)
  sync_sym(49) = icos(2)
  sync_sym(50) = icos(3)
  sync_sym(51) = icos(4)
  do i = 52, 95
     is_data(i) = 1
     data_idx(i) = i - 8
  enddo
  sync_sym(96) = icos(1)
  sync_sym(97) = icos(2)
  sync_sym(98) = icos(3)
  sync_sym(99) = icos(4)

  snr_linear = 10.0**(snr_est / 10.0) * (2500.0 / 180.0)
  sigma2 = 1.0 / max(1.0 + snr_linear, 1.0e-6)

  nsps_down_real = 8.0
  chan_start = (/0, 47, 95/)

! Group 1: known start state (state 1, theta=0)
  phase_sum = cmplx(0.0, 0.0)
  s_sync = 1
  do j_sync = 1, 4
     idx_start_sync = nint(real(chan_start(1) + j_sync - 1) * &
          nsps_down_real) + 1
     corr_sync = cmplx(0.0, 0.0)
     do k_sync = 1, NSS
        idx_sync = idx_start_sync + k_sync - 1
        if(idx_sync .ge. 1 .and. idx_sync .le. npts) then
           corr_sync = corr_sync + cd(idx_sync) * &
                conjg(mf_bank(k_sync, s_sync, icos(j_sync)))
        endif
     enddo
     phase_sum = phase_sum + corr_sync
     s_sync = next_state(s_sync, icos(j_sync))
  enddo
  phi(1) = atan2(aimag(phase_sum), real(phase_sum))

! Groups 2-3: search correlative states, resolve pi/2 ambiguity
  do igrp = 2, 3
     best_mag = 0.0
     best_sum = cmplx(0.0, 0.0)
     do s_try = 1, 16
        phase_sum = cmplx(0.0, 0.0)
        s_sync = s_try
        do j_sync = 1, 4
           idx_start_sync = nint(real(chan_start(igrp) + j_sync - 1) * &
                nsps_down_real) + 1
           corr_sync = cmplx(0.0, 0.0)
           do k_sync = 1, NSS
              idx_sync = idx_start_sync + k_sync - 1
              if(idx_sync .ge. 1 .and. idx_sync .le. npts) then
                 corr_sync = corr_sync + cd(idx_sync) * &
                      conjg(mf_bank(k_sync, s_sync, icos(j_sync)))
              endif
           enddo
           phase_sum = phase_sum + corr_sync
           s_sync = next_state(s_sync, icos(j_sync))
        enddo
        mag_try = abs(phase_sum)
        if(mag_try .gt. best_mag) then
           best_mag = mag_try
           best_sum = phase_sum
        endif
     enddo

     c_ref = cmplx(cos(phi(igrp-1)), sin(phi(igrp-1)))
     best_real = -1.0e30
     phi(igrp) = phi(igrp-1)
     do k_phase = 0, 3
        select case(k_phase)
           case(0); c_derot = best_sum
           case(1); c_derot = cmplx(aimag(best_sum), -real(best_sum))
           case(2); c_derot = cmplx(-real(best_sum), -aimag(best_sum))
           case(3); c_derot = cmplx(-aimag(best_sum), real(best_sum))
        end select
        r_align = real(c_derot * conjg(c_ref))
        if(r_align .gt. best_real) then
           best_real = r_align
           phi(igrp) = atan2(aimag(c_derot), real(c_derot))
        endif
     enddo
  enddo

! Unwrap phase
  dphi = phi(2) - phi(1)
  if(dphi .gt. 3.14159265) phi(2) = phi(2) - 6.28318530
  if(dphi .lt. -3.14159265) phi(2) = phi(2) + 6.28318530
  dphi = phi(3) - phi(2)
  if(dphi .gt. 3.14159265) phi(3) = phi(3) - 6.28318530
  if(dphi .lt. -3.14159265) phi(3) = phi(3) + 6.28318530

! Piecewise-linear phase interpolation
  do i = 1, npts
     sym_pos = real(i - 1) / nsps_down_real
     if(sym_pos .le. 48.5) then
        frac = (sym_pos - 1.5) / (48.5 - 1.5)
        phase_interp = phi(1) + frac * (phi(2) - phi(1))
     else
        frac = (sym_pos - 48.5) / (96.5 - 48.5)
        phase_interp = phi(2) + frac * (phi(3) - phi(2))
     endif
     cd_rot(i) = cd(i) * cmplx(cos(phase_interp), -sin(phase_interp))
  enddo

! Branch metrics (first pass)
  call compute_branch_metrics_all(cd_rot, npts, NSS, sigma2, &
       bm_out, NSYM, 0)
  do n = 1, NSYM
     if(is_data(n) .eq. 0 .and. sync_sym(n) .ge. 0) then
        call force_sync_metrics(bm_out(:,:,n), sync_sym(n))
     endif
  enddo

! Residual per-symbol phase from cd_rot correlations (no soft bits needed)
  do n = 1, NSYM
     idx_dd = nint(real(n - 1) * nsps_down_real) + 1
     best_mag = 0.0
     corr_persym(n) = cmplx(0.0, 0.0)
     do s_try = 1, 16
        do i_sym = 0, 3
           corr_dd = cmplx(0.0, 0.0)
           do k_dd = 1, NSS
              n_dd = idx_dd + k_dd - 1
              if(n_dd .ge. 1 .and. n_dd .le. npts) then
                 corr_dd = corr_dd + cd_rot(n_dd) * &
                      conjg(mf_bank(k_dd, s_try, i_sym))
              endif
           enddo
           mag_try = abs(corr_dd)
           if(mag_try .gt. best_mag) then
              best_mag = mag_try
              corr_persym(n) = corr_dd
           endif
        enddo
     enddo
  enddo

  do n = 1, NSYM
     phase_raw(n) = atan2(aimag(corr_persym(n)), real(corr_persym(n)))
     phase_raw(n) = phase_raw(n) - &
          nint(phase_raw(n) / 1.5707963) * 1.5707963
  enddo

  if(snr_est .gt. -5.0) then
     alpha_phase = 0.6
  else if(snr_est .gt. -12.0) then
     alpha_phase = 0.4
  else
     alpha_phase = 0.25
  endif

  phase_smooth(1) = phase_raw(1)
  do n = 2, NSYM
     phase_smooth(n) = alpha_phase * phase_raw(n) + &
          (1.0 - alpha_phase) * phase_smooth(n-1)
  enddo
  do n = NSYM - 1, 1, -1
     phase_smooth(n) = 0.5 * phase_smooth(n) + &
          0.5 * (alpha_phase * phase_raw(n) + &
          (1.0 - alpha_phase) * phase_smooth(n+1))
  enddo

  do i = 1, npts
     sym_pos = real(i - 1) / nsps_down_real
     n = int(sym_pos) + 1
     if(n .lt. 1) n = 1
     if(n .ge. NSYM) then
        phase_interp = phase_smooth(NSYM)
     else
        frac = sym_pos - real(n - 1)
        phase_interp = phase_smooth(n) + &
             frac * (phase_smooth(n+1) - phase_smooth(n))
     endif
     cd_rot(i) = cd_rot(i) * cmplx(cos(phase_interp), -sin(phase_interp))
  enddo

! Branch metrics (corrected) + re-force sync -> final bm_out
  call compute_branch_metrics_all(cd_rot, npts, NSS, sigma2, &
       bm_out, NSYM, 0)
  do n = 1, NSYM
     if(is_data(n) .eq. 0 .and. sync_sym(n) .ge. 0) then
        call force_sync_metrics(bm_out(:,:,n), sync_sym(n))
     endif
  enddo

  return
end subroutine ft1_bm_prep


subroutine ft1_fading_sync(cd, npts, kmax, df, i0, nk)
!
! Frame start and frequency for ft1_fading_decode: the kmax best (start, frequency) pairs.
!
! WHY NOT sync1d_ft1. It adds the three groups' magnitudes, so on a fading path a strong stretch
! of data that happens to look like the Costas pattern beats the true start when a fade takes one
! of the groups: the sync then lands whole symbols off, however strong the signal. Here each group
! is judged by the share rho of ITS OWN energy that the pattern explains, scored -log(1 - rho)
! (the likelihood ratio for an unknown amplitude and phase per group), so a faded group that fits
! counts as much as a strong one.
!
! Input:
!   cd(0:npts-1)  complex baseband, 224 Hz, 8 samples per symbol
!   kmax          pairs wanted
! Output:
!   df(kmax)      frequency offset, Hz (+-12 Hz searched in 0.5 Hz steps, then interpolated)
!   i0(kmax)      frame start, 0-indexed sample
!   nk            pairs found, best first
!
  use cpm_trellis_mod
  use matched_filter_bank_mod
  implicit none
  integer, intent(in)  :: npts, kmax
  complex, intent(in)  :: cd(0:npts-1)
  real, intent(out)    :: df(kmax)
  integer, intent(out) :: i0(kmax), nk

  integer, parameter :: NF = 24            ! Frequency steps each way
  integer, parameter :: NT = 205           ! Latest start, as in the coarse sync
  integer, parameter :: NG = 32            ! Samples in one sync group
  real, parameter :: DF_STEP = 0.5
  real, parameter :: RHO_SOFT = 0.03       ! Keeps the score finite for a perfect fit
  real, parameter :: UNUSED = -1.0         ! Below every score (the lowest is just under zero)
  real, parameter :: TWOPI = 6.2831853
  complex :: ref(NG,16), cr(0:npts-1), z
  real    :: score(0:NT,-NF:NF), energy, best, total, th, d
  integer :: icos(4), igroup(3), loc(2)
  integer :: s, st, i, j, k, ig, i1, n, it, jf, nstate

  icos = (/0,2,3,1/)
  igroup = (/0, 47*8, 95*8/)

! The group's waveform from each correlative state (theta is an unknown phase like any other).
  do s = 1, 16
     st = s
     do i = 1, 4
        do k = 1, 8
           ref((i-1)*8+k, s) = 0.5*conjg(mf_bank(k, st, icos(i)))   ! Unit energy over the group
        enddo
        st = next_state(st, icos(i))
     enddo
  enddo

  do jf = -NF, NF
     do i = 0, npts-1
        th = TWOPI*DF_STEP*jf*i/224.0
        cr(i) = cd(i)*cmplx(cos(th), -sin(th))
     enddo
     do it = 0, NT
        total = 0.0
        do ig = 1, 3
           i1 = it + igroup(ig)
           n = min(NG, npts-i1)
           if(n .lt. 8) cycle              ! A late frame loses its last group
           energy = 1.0e-9
           do i = i1, i1+n-1
              energy = energy + real(cr(i))**2 + aimag(cr(i))**2
           enddo
           nstate = 16
           if(ig .eq. 1) nstate = 1        ! The frame starts in state 1
           best = 0.0
           do s = 1, nstate
              z = sum(cr(i1:i1+n-1)*ref(1:n, s))
              best = max(best, real(z)**2 + aimag(z)**2)
           enddo
           best = best/energy*NG/n
           total = total - log(max(1.0 + RHO_SOFT - best, RHO_SOFT))*n/NG
        enddo
        score(it, jf) = total
     enddo
  enddo

  nk = 0
  do k = 1, kmax
     loc = maxloc(score)
     it = loc(1) - 1
     jf = loc(2) - NF - 1
     if(score(it, jf) .le. UNUSED) exit
     d = 0.0
     if(abs(jf) .lt. NF) then
        if(min(score(it, jf-1), score(it, jf+1)) .gt. UNUSED) then
           d = score(it, jf-1) - 2.0*score(it, jf) + score(it, jf+1)
           if(d .lt. 0.0) then
              d = 0.5*(score(it, jf-1) - score(it, jf+1))/d
           else
              d = 0.0
           endif
        endif
     endif
     nk = k
     i0(k) = it
     df(k) = (jf + d)*DF_STEP
     ! The next pair is another place, not this peak's shoulder.
     j = max(-NF, jf-4)
     score(max(0,it-4):min(NT,it+4), j:min(NF,jf+4)) = UNUSED
  enddo
  return
end subroutine ft1_fading_sync


subroutine ft1_fading_decode(cd, npts, i0, snr_est, message91, nharderror)
!
! Turbo decoder for a fading path: the carrier phase is followed symbol by symbol.
!
! turbo_decode_ft1 takes one carrier phase from the first sync group and holds it for the whole
! 3.5 s over. A fading path turns the phase during the over, and from there on every symbol is
! read against the wrong reference, which no amount of signal cures.
!
! METHOD: the discretized-phase BCJR. The channel phase is a random walk over NPH levels, detected
! jointly with the symbols on an expanded trellis (A. Barbieri and G. Colavolpe, "Simplified
! Soft-Output Detection of CPM Signals over Coherent and Phase Noise Channels", IEEE Trans.
! Wireless Commun., vol. 6, no. 7, 2007, section IV; they give 8p levels as enough, p = 4 phase
! states for h = 1/2, hence 32). The trellis phase theta and the channel phase only ever appear as
! a sum, so the state is (16 correlative states) x (total phase): 512, not 64 x 32. The recursions
! run on probabilities, normalized each symbol; no logarithms inside the loop.
!
! The amplitude is taken from the power around each symbol, so a stretch lost in a fade carries
! little weight. There is no OSD here: it gains nothing measurable on this road and it is the
! step that turns noise into messages.
!
! Input:
!   cd(0:npts-1)  complex baseband at the found frequency, unit mean power, 224 Hz
!   i0            frame start, 0-indexed sample
!   snr_est       SNR estimate (dB, 2500 Hz BW)
! Output:
!   message91(91) decoded message and CRC bits
!   nharderror    hard errors, -1 if there is no decode
!
  use cpm_trellis_mod
  use matched_filter_bank_mod
  implicit none
  integer, intent(in)    :: npts, i0
  complex, intent(in)    :: cd(0:npts-1)
  real, intent(in)       :: snr_est
  integer*1, intent(out) :: message91(91)
  integer, intent(out)   :: nharderror

  integer, parameter :: NSYM = 99, NBITS = 174, NC = 16
  integer, parameter :: NPH = 32           ! Phase levels, 11.25 degrees apart
  integer, parameter :: NQ = NPH/4         ! Levels in the pi/2 a symbol step turns
  integer, parameter :: NITER = 8          ! Turbo iterations
  integer, parameter :: NAVG = 4           ! Power average: this many symbols each side
  real, parameter :: WALK_DEG = 10.0       ! Phase walk per symbol, standard deviation
  real, parameter :: SELF_NOISE = 0.03     ! Phase steps, timing and echoes, share of the signal
  real, parameter :: TWOPI = 6.2831853

  real, allocatable :: gam(:,:,:,:)        ! Branch likelihoods (phase, corr. state, symbol, n)
  real, allocatable :: alpha(:,:,:)        ! Forward state probabilities
  real    :: beta(0:NPH-1,NC), beta_new(0:NPH-1,NC), t(0:NPH-1)
  real    :: cosp(0:NPH-1), sinp(0:NPH-1)
  real    :: apriori(NBITS), ext(NBITS), ext_cb(NBITS), ldpc(NBITS), zn(NBITS)
  real    :: prior(0:3), pu(0:3)
  real    :: noise, power, amp2, gain, zmax, x, w0, w1, w2, damp
  complex :: z(NC,0:3)
  integer :: sync_sym(NSYM), icos(4)
  integer :: n, c, u, k, p, s1, s2, c_next, m, m1, m2, idx, ib, it, nbp
  integer :: nhd, iter_bp, ncheck
  integer*1 :: apmask(NBITS), cw(NBITS)

  message91 = 0
  nharderror = -1
  apmask = 0

  icos = (/0,2,3,1/)
  sync_sym = -1
  sync_sym(1:4) = icos
  sync_sym(48:51) = icos
  sync_sym(96:99) = icos

  do p = 0, NPH-1
     cosp(p) = cos(TWOPI*p/NPH)
     sinp(p) = sin(TWOPI*p/NPH)
  enddo

  allocate(gam(0:NPH-1,NC,0:3,NSYM), alpha(0:NPH-1,NC,0:NSYM))

! ================================================================
! Branch likelihoods. Total power is 1, so the noise share follows from the SNR.
! ================================================================
  noise = 1.0/(1.0 + 10.0**(snr_est/10.0)*2500.0/180.0)
  do n = 1, NSYM
     m1 = max(1, n-NAVG)
     m2 = min(NSYM, n+NAVG)
     power = 0.0
     do idx = max(0, i0+(m1-1)*8), min(npts-1, i0+m2*8-1)
        power = power + real(cd(idx))**2 + aimag(cd(idx))**2
     enddo
     power = power/(8*(m2-m1+1))
     amp2 = max(power-noise, 0.05*(1.0-noise))
     gain = 2.0*sqrt(8.0*amp2)/(noise + SELF_NOISE*amp2)

     zmax = 0.0
     do u = 0, 3
        do c = 1, NC
           z(c,u) = cmplx(0.0, 0.0)
           do k = 1, 8
              idx = i0 + (n-1)*8 + k - 1
              if(idx .ge. 0 .and. idx .lt. npts) &
                   z(c,u) = z(c,u) + cd(idx)*conjg(mf_bank(k,c,u))
           enddo
           zmax = max(zmax, abs(z(c,u)))
        enddo
     enddo
     do u = 0, 3
        do c = 1, NC
           if(sync_sym(n) .ge. 0 .and. sync_sym(n) .ne. u) then
              gam(:,c,u,n) = 0.0
           else
              gam(:,c,u,n) = exp(gain*(real(z(c,u))*cosp + aimag(z(c,u))*sinp - zmax))
           endif
        enddo
     enddo
  enddo

! Phase walk from one symbol to the next: a Gaussian over the two nearest levels each way.
  x = 360.0/NPH/WALK_DEG
  w1 = exp(-0.5*x*x)
  w2 = exp(-2.0*x*x)
  w0 = 1.0/(1.0 + 2.0*w1 + 2.0*w2)
  w1 = w1*w0
  w2 = w2*w0

! ================================================================
! Turbo loop
! ================================================================
  apriori = 0.0
  do it = 1, NITER

! Forward. The correlative state is known at the start, the phase is not.
     alpha(:,:,0) = 0.0
     alpha(:,1,0) = 1.0/NPH
     do n = 1, NSYM
        call symbol_prior(n)
        alpha(:,:,n) = 0.0
        do u = 0, 3
           if(sync_sym(n) .ge. 0 .and. sync_sym(n) .ne. u) cycle
           do s1 = 0, 3
              c_next = u*4 + s1 + 1
              do s2 = 0, 3
                 c = s1*4 + s2 + 1
                 t = alpha(:,c,n-1)*gam(:,c,u,n)*prior(u)
                 ! The oldest symbol leaves the pulse and adds its s2 quarter turns.
                 m = s2*NQ
                 alpha(m:NPH-1,c_next,n) = alpha(m:NPH-1,c_next,n) + t(0:NPH-1-m)
                 if(m .gt. 0) alpha(0:m-1,c_next,n) = alpha(0:m-1,c_next,n) + t(NPH-m:NPH-1)
              enddo
           enddo
        enddo
        do c = 1, NC
           call walk(alpha(:,c,n))
        enddo
        alpha(:,:,n) = alpha(:,:,n)/max(sum(alpha(:,:,n)), 1.0e-35)
     enddo

! Backward, with the extrinsic LLRs. The end state is unknown.
     beta = 1.0
     do n = NSYM, 1, -1
        call symbol_prior(n)
        do c = 1, NC
           call walk(beta(:,c))
        enddo
        beta_new = 0.0
        pu = 0.0
        do u = 0, 3
           if(sync_sym(n) .ge. 0 .and. sync_sym(n) .ne. u) cycle
           do s1 = 0, 3
              c_next = u*4 + s1 + 1
              do s2 = 0, 3
                 c = s1*4 + s2 + 1
                 m = s2*NQ
                 t(0:NPH-1-m) = beta(m:NPH-1,c_next)
                 if(m .gt. 0) t(NPH-m:NPH-1) = beta(0:m-1,c_next)
                 t = t*gam(:,c,u,n)
                 pu(u) = pu(u) + sum(alpha(:,c,n-1)*t)
                 beta_new(:,c) = beta_new(:,c) + t*prior(u)
              enddo
           enddo
        enddo
        if(sync_sym(n) .lt. 0) then
           ! Gray map: first bit set for symbols 2 and 3, second for 1 and 2.
           ib = first_bit(n)
           pu = pu*prior + 1.0e-30
           ext(ib)   = log((pu(2)+pu(3))/(pu(0)+pu(1))) - apriori(ib)
           ext(ib+1) = log((pu(1)+pu(2))/(pu(0)+pu(3))) - apriori(ib+1)
        endif
        beta = beta_new/max(sum(beta_new), 1.0e-35)
     enddo
     ext = max(-30.0, min(30.0, ext))

! LDPC, on the schedule of turbo_decode_ft1.
     call ft1_interleave_real(ext, ext_cb, -1)
     nbp = 30
     if(it .le. 5) nbp = 20
     if(it .le. 2) nbp = 10
     call bpdecode174_91_beliefs(ext_cb, apmask, nbp, zn, nhd, iter_bp, ncheck)
     if(ncheck .eq. 0 .and. nhd .ge. 0) then
        cw = 0
        where(zn .gt. 0.0) cw = 1
        ! No belief either way reads as all zeros, which passes parity and CRC. Not a message.
        if(any(cw .ne. 0)) then
           message91 = cw(1:91)
           nharderror = nhd
        endif
        return
     endif
     if(it .ge. 5 .and. ncheck .gt. 40) return

     ldpc = max(-30.0, min(30.0, zn - ext_cb))
     damp = 0.7
     if(it .le. 5) damp = 0.5
     if(it .le. 2) damp = 0.3
     call ft1_interleave_real(ldpc, apriori, 1)
     apriori = damp*apriori
  enddo
  return

contains

  integer function first_bit(nn)
  ! Index of the first of the two coded bits that data symbol position nn carries.
    integer, intent(in) :: nn
    first_bit = 2*(nn-5) + 1
    if(nn .gt. 51) first_bit = 2*(nn-9) + 1
  end function first_bit

  subroutine symbol_prior(nn)
    integer, intent(in) :: nn
    real :: l1, l2
    prior = 1.0
    if(sync_sym(nn) .ge. 0) return
    l1 = apriori(first_bit(nn))
    l2 = apriori(first_bit(nn)+1)
    prior = (/0.0, l2, l1+l2, l1/)
    prior = exp(prior - maxval(prior))
  end subroutine symbol_prior

  subroutine walk(v)
    real, intent(inout) :: v(0:NPH-1)
    real :: e(-2:NPH+1)
    e(0:NPH-1) = v
    e(-2:-1) = v(NPH-2:NPH-1)
    e(NPH:NPH+1) = v(0:1)
    v = w0*v + w1*(e(-1:NPH-2) + e(1:NPH)) + w2*(e(-2:NPH-3) + e(2:NPH+1))
  end subroutine walk

end subroutine ft1_fading_decode

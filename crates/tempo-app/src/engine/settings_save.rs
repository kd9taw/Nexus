//! WHICH SETTINGS A SAVE MAY CHANGE WITHOUT DROPPING WHAT WAITS TO BE SENT.
//!
//! A settings save drops an over that is planned and not yet keyed, and the Tempo messages waiting
//! their turn, because it can rewrite anything the transmit gate read (`Engine::apply_settings`).
//! Settings saves each change by itself, so choosing another date format would drop them too.
//!
//! [`keeps_waiting_overs`] compares the settings before the save with those after it, under the
//! engine lock and once every field has settled, and answers `true` only when every field that
//! differs is on the list below.
//!
//! ⛔ THE LIST NAMES WHAT DOES **NOT** AFFECT TRANSMITTING. A field that is not on it counts as
//! affecting it, so one added to [`Settings`] later drops what waits until somebody has checked it
//! and listed it here. Not sure about a field: leave it off. Nothing a radio profile holds may be
//! listed: such a field is part of the radio.

use crate::settings::Settings;

/// Builds [`NOT_TRANSMITTING`] and [`with_listed_fields_of`] from one list, so the names a test
/// reads are the fields the comparison skips.
macro_rules! not_transmitting {
    ($($field:ident,)+) => {
        /// The names of the listed fields.
        #[cfg(test)]
        pub(super) const NOT_TRANSMITTING: &[&str] = &[$(stringify!($field)),+];

        /// `was`, with every listed field as `now` has it.
        fn with_listed_fields_of(mut was: Settings, now: &Settings) -> Settings {
            $(was.$field.clone_from(&now.$field);)+
            was
        }
    };
}

not_transmitting! {
    // What the screens show.
    units,
    date_format,
    scale_digits_pct,
    wheel_tune_sensitivity,
    zero_lower_digits,
    announce_verbosity,
    alternate_erase_button,
    erase_decodes_after_band_change,
    // Alerts, pop-ups and sounds.
    popup_notifications,
    popup_min_secs,
    popup_corner,
    alert_my_call,
    alert_cq,
    alert_new,
    pota_new_activation_alert,
    alert_my_call_sound,
    alert_new_sound,
    alert_cq_sound,
    pota_new_activation_sound,
    sound_tx_state,
    sound_decode_tick,
    sound_cw_turn,
    sound_log_prompt,
    sound_volume_pct,
    sound_tones,
    sound_files,
    sat_pass_alert_sound_off,
    // What the Needed board marks and which spots alert.
    alert_confirm_tier,
    show_wpx_needs,
    show_wae_needs,
    show_county_needs,
    new_mode_by_class,
    alert_dxcc_bands,
    alert_grid_bands,
    alert_rare_grid_bands,
    alert_continents,
    alert_entities,
    pounce_threshold,
    // JS8's looks and sounds.
    js8_pane_style,
    js8_sounds,
    js8_sound_files,
    js8_sound_device,
    js8_highlight_primary,
    js8_highlight_secondary,
    js8_pills,
    js8_word_suggestions,
    js8_reset_activity,
    // What is written in the log and to files.
    log_reports_to_comments,
    log_space_weather,
    save_wav,
    save_qso_wav,
    write_all_txt,
    diag_debug_log,
    history_snapshot_days,
    logbook_columns,
    logbook_filters,
    // Contacts passed on to, and taken from, other programs.
    n3fjp_host,
    n3fjp_port,
    n3fjp_use_enter,
    n3fjp_report_band,
    n3fjp_upload,
    dxkeeper_host,
    dxkeeper_base_port,
    dxkeeper_uploads,
    adif_tcp_host,
    adif_tcp_port,
    n1mm_addr,
    n1mm_upload,
    hrd_logging,
    hrd_udp_addr,
    freedv_log,
    freedv_log_port,
    freedv_heard,
    freedv_heard_port,
    log_intake_lan,
    log_intake_peer,
    // LoTW.
    lotw_max_age_days,
    lotw_username,
    lotw_last_qsl,
    lotw_cursor_every_call,
    lotw_sweep_year,
    lotw_sweep_since,
    lotw_station_location,
    lotw_use_adif_location,
    tqsl_path,
    lotw_auto_upload,
    lotw_auto_upload_hours,
    lotw_last_auto_upload_unix,
    // eQSL, QRZ and the callbooks.
    eqsl_username,
    eqsl_last_sync,
    eqsl_upload,
    eqsl_upload_from,
    eqsl_qth_nickname,
    qrz_username,
    hamqth_username,
    callbook_cache_days,
    callbook_update_pace_secs,
    callbook_update_daily_cap,
    callook_lookup,
    qrz_logbook_upload,
    qrz_logbook_upload_from,
    qrz_auto_sync,
    qrz_sync_hours,
    qrz_last_sync_unix,
    qrz_fetch_after_logid,
    qrz_fetch_started_unix,
    qrz_sync_book,
    qrz_sync_books,
    // ClubLog, HRDLog, World Radio League, Cloudlog, PSK Reporter.
    clublog_email,
    clublog_callsign,
    clublog_api_key,
    clublog_upload,
    clublog_upload_from,
    hrdlog_upload,
    wrl_upload,
    wrl_logbook_id,
    cloudlog_url,
    cloudlog_station_id,
    cloudlog_upload,
    pskreporter,
    // The spot networks.
    cluster_enabled,
    freedv_list,
    cluster_host,
    cluster_hosts,
    cluster_ssid,
    cluster_nodes_auto,
    opening_regional,
    aprs_is_weather,
    aprs_is_objects,
    aprs_station_ttl_min,
    // What a contest's file and boards say, never its exchange.
    contest_email,
    contest_club,
    contest_operators,
    contest_category_transmitter,
    contest_category_overlay,
    contest_address,
    contest_address_city,
    contest_address_state,
    contest_address_postalcode,
    contest_address_country,
    contest_soapbox,
    contest_category_band,
    fd_bonuses,
    fd_bonuses_planned,
    fd_bonus_counts,
    fd_objectives,
    fd_objectives_planned,
    fd_scoreboard,
    fd_scoreboard_port,
    connect_web,
    connect_web_port,
    // Predictions, lists, and choices with one writer of their own.
    prop_engine,
    prop_engine_moved,
    prop_engine_note_due,
    ant_tx_gain_dbi,
    ant_rx_gain_dbi,
    antenna_kind,
    ant_type_gain_dbi,
    ant_gain_answered,
    journey_streak_enabled,
    scp_enabled,
    scp_auto_update,
    hidden_bands,
    added_bands,
    beta_updates,
    launch_at_login,
    remote_autostart_offer_answered,
    setup_wizard_seen,
    experience_level,
}

/// Whether a form save that turned `was` into `now` leaves alone what waits to be sent: every field
/// that differs is on the list.
pub(super) fn keeps_waiting_overs(was: Settings, now: &Settings) -> bool {
    let mut was = with_listed_fields_of(was, now);
    // Every save writes the flat rig fields and the dial into the active radio's profile, whatever
    // it changed. The flat fields and the dial are compared themselves, so that write alone is no
    // change.
    was.sync_active_from_flat();
    let tune = (was.dial_mhz, was.band.clone(), was.sideband.clone());
    let active = was.active_radio;
    if let Some(p) = was.radios.iter_mut().find(|p| p.id == active) {
        (p.last_dial_mhz, p.last_band, p.last_sideband) = tune;
    }
    was == *now
}

/// Whether an edit of one radio ([`Engine::update_radio_profile`]) that turned `was` into `now`
/// leaves alone what waits to be sent: the form save's own answer, asked of everything but the
/// radios not in use, which nothing that waits was planned for. The edit does not write the dial
/// into the profile of the radio in use, as every save does, so that is made good here first.
pub(super) fn radio_edit_keeps_waiting_overs(mut was: Settings, now: &Settings) -> bool {
    let mut now = now.clone();
    now.sync_active_from_flat();
    let active = now.active_radio;
    if let Some(p) = now.radios.iter_mut().find(|p| p.id == active) {
        (p.last_dial_mhz, p.last_band, p.last_sideband) =
            (now.dial_mhz, now.band.clone(), now.sideband.clone());
    }
    for p in was.radios.iter_mut().filter(|p| p.id != active) {
        if let Some(edited) = now.radios.iter().find(|q| q.id == p.id) {
            p.clone_from(edited);
        }
    }
    keeps_waiting_overs(was, &now)
}

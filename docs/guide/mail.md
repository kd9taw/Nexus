# Mail

> **Mail is hidden for now.** Winlink's production server refuses client software it has
> not registered, and it refuses Nexus, so Mail cannot get or send mail for anyone. Nexus
> hides the screen until that is resolved: Mail is not in Settings ▸ Nexus itself ▸ Features, and
> **Networks** in the bar stays greyed, even if you had turned Mail on. Mail you have saved,
> and your Winlink password in this computer's keychain, are kept as they are. The rest of
> this page describes the screen as it was before it was hidden.

Mail reads and sends Winlink email over the internet. You write to a callsign or an
email address, and your mail waits in an Outbox until you ask Nexus to send it.
Nothing on this screen uses your radio: there is no RF path here yet, and nothing
keys a transmitter.

> **Not tested against a live Winlink server yet.** So far Mail has only run against a
> stand-in server built for testing, so a real server may behave differently. Treat it
> as a trial, and do not rely on it for anything that matters until this note is gone.

Nexus works with the Winlink system but is not affiliated with or endorsed by Winlink
or the Amateur Radio Safety Foundation (ARSFI).

Mail ships off. Once it returns, turn it on in [Settings ▸ Nexus itself ▸ Features](settings-reference.md#features),
and **Networks** in the bar across the top opens it. Until then Networks stays greyed.

## Set up your account

Under **Account**, check your callsign and type your Winlink password, then press
**Save password**. Nexus remembers the callsign you type here, separately from your station
callsign, because a Winlink account can be a different one. The password goes into this computer's keychain. Nexus never shows
it again, and it does not cross the network: the server asks a question that only
someone with the password can answer, and Nexus sends the answer.

The session itself is not encrypted, like every Winlink session over telnet. Someone on
the network path between you and the server can read your mail, and could work at the
answer to guess a weak password. Use a strong one.

> **Use an account you already have.** Nexus has not been tried with a callsign that
> Winlink does not know yet, so set your account up with Winlink first and save its
> password here.

## Get and send mail

Press **Get and send mail**. Nexus opens one session, sends what is in your Outbox,
collects what is waiting for you, and closes. It only does this when you press the
button: it never connects by itself, never checks on a timer, and does not retry after
a failure. **Disconnect** ends a session early, and it is safe: anything the server has
not confirmed stays on this computer, in Outbox or Unconfirmed.

The **Session** pane shows what happened in the server's and the protocol's own words.
If something goes wrong, the answer is usually in that log.

## Writing a message

Press **New message**. **To** and **Cc** take callsigns or email addresses, separated by
commas. **Put in Outbox** saves the message, and it goes the next time you press
**Get and send mail**. Until then you can open it in the Outbox and **Take back** it.

Winlink messages are plain text in plain English letters, digits and punctuation, so
Nexus refuses accents and symbols rather than change your words without telling you.
The subject can be 128 characters at most, and a message needs a subject and some text.
Attachments, forms and position reports are not here yet.

What you send is your responsibility as the licensee, as it is on the air. Email from
Winlink can cross amateur radio on its way to someone, so the rules on what amateur
radio may carry still apply.

## The folders

- **Inbox** holds what you received. Open a message to read it, and **Reply** to answer
  its sender.
- **Outbox** holds what is waiting to go.
- **Sent** holds what a server took. Those copies stay. Nexus keeps a record of what
  your station sent, and there is no delete for it.
- **Unconfirmed** holds what was being sent when a connection was lost. It may have
  arrived, and nobody on this side can know yet, so **you do not need to write it again**.
  The next session offers it again under the same message identity. If the server says it
  already has it, it moves to Sent. If the server does not have it, it goes again. You
  cannot take these back, because they may already have gone.
- **Declined** holds what a server would not take, so as far as Nexus knows it was not
  delivered. Mail that was sent and then unconfirmed does not end up here just because the
  server already has it.

A message counts as sent only once the server speaks again after taking it. These answers
have only been seen from a stand-in server so far, so a real one may differ.

## Where it lives

Your mail is in the `winlink` folder inside your Nexus data folder, with your logbook,
and moves with it when you move the data folder. Your password does not: it stays in
this computer's keychain.

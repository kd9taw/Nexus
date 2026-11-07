# Mail

Mail reads and sends Winlink email over the internet. You write to a callsign or an
email address, and your mail waits in an Outbox until you ask Nexus to send it.
Nothing on this screen uses your radio: there is no RF path here yet, and nothing
keys a transmitter.

> **Not tested against a live Winlink server yet.** So far Mail has only run against a
> stand-in server built for testing, so a real server may behave differently. Treat it
> as a trial, and do not rely on it for anything that matters until this note is gone.

Nexus works with the Winlink system but is not affiliated with or endorsed by Winlink
or the Amateur Radio Safety Foundation (ARSFI).

Mail ships off. Turn it on in [Settings ▸ App ▸ Features](settings-reference.md#features),
and it joins the rail.

## Set up your account

Under **Account**, check your callsign and type your Winlink password, then press
**Save password**. The password goes into this computer's keychain. Nexus never shows
it again, and it does not cross the network: the server asks a question that only
someone with the password can answer, and Nexus sends the answer.

> **The first connection can create an account.** If Winlink does not know your
> callsign, your first connection may create an account for it, using the password you
> saved. Use the callsign you mean to keep and a password you are happy to keep. If you
> already have an account, use its password.

## Get and send mail

Press **Get and send mail**. Nexus opens one session, sends what is in your Outbox,
collects what is waiting for you, and closes. It only does this when you press the
button: it never connects by itself, never checks on a timer, and does not retry after
a failure. **Disconnect** ends a session early, and it is safe: anything the server has
not confirmed stays in your Outbox.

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
- **Declined** holds what a server answered it already has, or refuses. The protocol
  uses one answer for both, so Nexus cannot tell you which. If a session dropped just
  after sending, the message probably arrived and the server is saying it already has
  it. If not, the server refused it, so it did not go.

A message counts as sent only once the server speaks again after taking it. If the
connection drops before that, the message stays in your Outbox and is offered again
next time under the same message identity, which a server that already has it should
decline. That is how Declined can hold a message that did arrive.

## Where it lives

Your mail is in the `winlink` folder inside your Nexus data folder, with your logbook,
and moves with it when you move the data folder. Your password does not: it stays in
this computer's keychain.

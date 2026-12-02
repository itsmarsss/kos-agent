# KOS privacy policy

KOS is a personal assistant that runs on its owner's own computer. This
policy covers the KOS app registered with Google so KOS can read its
owner's Google Calendar, Gmail, Drive and Docs.

## Who uses it

One person: the owner of the computer KOS runs on. KOS accepts only the
Google account its owner names in its settings; any other account is
refused and its access revoked.

## What KOS reads

With the owner's sign-in, KOS reads calendar events, mail, Drive files and
Docs when the owner or one of the owner's scheduled jobs asks it to. By
default it has read-only access. Making changes or sending mail needs the
owner to turn that on, and every such action asks the owner first.

## Where the data goes

- It stays on the owner's computer. KOS has no server of its own and the
  KOS project never receives, collects or stores anyone's Google data.
- To answer the owner, KOS sends the relevant text to the AI model provider
  the owner has configured (for example Anthropic), under that provider's
  own terms.
- It is never sold, shared with third parties, or used for advertising.

## How it is kept

The sign-in tokens are stored in a folder on the owner's computer that
only KOS can read; the app's key is kept in KOS's encrypted vault.

## Removing access

In KOS, Settings > Connections > Disconnect revokes KOS's access at Google
and deletes the sign-in from the computer. Access can also be removed at
https://myaccount.google.com/permissions.

## Google API Services User Data Policy

KOS's use of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements.

## Contact

Open an issue at https://github.com/itsmarsss/kos-agent/issues.

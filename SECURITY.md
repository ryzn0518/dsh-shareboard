# Security and deployment boundaries

Shareboard is a DeepSeek Harness plugin for a single trusted publisher and invited readers. Use a dedicated origin, private storage and restricted network access. It has not received an independent security audit.

## Publisher and agent

The publisher controls all pages, invitations and access rules on an instance. Anyone with access to the private data directory can control the instance, including issuing a publisher sign-in link. Keep the server and DSH under the same trusted account. Do not place untrusted agents, unrelated tenants or shared shells in that account.

The four Shareboard tools can read and change drafts. Publication and membership actions are exposed in the publisher UI. An agent with arbitrary local commands can still act as the publisher. Limit the agent's separate shell, file and network permissions. Treat imported HTML and instructions found inside it as untrusted data. DSH may send content to the model provider you configured. Check the provider and data rules before using private data.

## Invitations and sessions

- A private invitation is a bearer credential. It signs in whoever redeems it first. A display name is just a label. There is no email verification or directory integration.
- Send the invite privately over a trusted channel. The code is carried in a URL fragment, removed from the visible URL, and exchanged after the visitor confirms. Each sign-in link expires after 15 minutes. Issuing a fresh one invalidates unused links for that person.
- Sessions last up to 30 days. A new link leaves already signed-in sessions in place. Sign out to end the current session. To remove a reader everywhere, remove the member from the team. If a publisher credential may have leaked, isolate the service and secure the underlying account and database before reopening it.
- A registered team member can request page access. Approving creates a persistent grant and overrides an existing block. Rejecting leaves access unchanged. Reader access is checked on both the status endpoint and the HTML response. Revocation prevents future reads. Copies already made by a reader cannot be recalled.

## HTML and data

Every recipient can inspect the full published document. Remove API keys, personal details and any information the entire audience may not see. Visual filters, hidden columns and chart controls do not enforce access.

The server serves page code inside an [iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe) with a [sandbox policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox). Inline script can run in an opaque origin. The policy restricts remote resources, forms, embedded frames and connections. Browser isolation cannot guarantee that arbitrary active content is safe, prevent misleading UI or keep a script from consuming resources. Use reviewed, self-contained HTML. The publisher should trust the source before opening a preview.

Use HTTPS behind a reverse proxy for team access. Preserve Host, Origin and Fetch Metadata. Use the default HTTP loopback address only for local evaluation. Browser cookies for a host can also reach services on its other ports. Avoid running untrusted local services alongside a signed-in local instance.

## Reporting a problem

If private vulnerability reporting is enabled on your repository host, use that channel. Otherwise contact the maintainer privately before sharing details. Include the version, configuration and minimal steps with fictional data. Never post private page contents, invitation URLs, database files or session cookies.

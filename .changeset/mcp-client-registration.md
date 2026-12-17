---
"skoop": minor
---

MCP clients that register themselves (RFC 7591) can now connect, desktop apps among them. A client posts its name and redirect URIs to `/oauth/register`, advertised as `registration_endpoint` in the authorization server metadata, and gets a `client_id` and no secret: only public clients, redirects to https or to a loopback port on this computer. From then on it signs in like a client with a metadata document, through the consent page, which marks it unverified since anyone can use any name; Settings › Devices lists it by that name and revokes it alike. Each address may register ten clients an hour, and a client nobody approved within a day is forgotten.

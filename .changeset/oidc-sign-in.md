---
"skoop": minor
"@skoop/web": minor
---

Sign in with your own provider: Skoop can offer sign-in at any OpenID Connect provider, such as Authentik, Keycloak or Pocket ID, next to passwords. Set `[auth.oidc]` in config.toml, or the same by environment, and the login page gets a "Sign in with …" button, also when you approve a TV or an app. It needs https for the provider and for Skoop. Someone new becomes a viewer, or your provider's groups decide who gets in and as what (`owner_groups`, `manager_groups`, `viewer_groups`). If you already have an account in Skoop, link the two under Settings → General first, or you get a second one; for a linked account the groups can lower the role, never raise it. Signing out at the provider can sign you out of Skoop too, once you give it Skoop's logout address. The README has the setup, and notes per provider. Passwords and existing accounts stay as they are.

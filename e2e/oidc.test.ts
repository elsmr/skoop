import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from "playwright";
import { daemon, fakes, home, removeTempDirs, skoopTyped } from "./harness";

const fake = fakes();
// Its end is near, which an owner is told.
const SCIM = {
  token: crypto.randomUUID() + crypto.randomUUID(),
  token_expires: Temporal.Now.plainDateISO().add({ days: 20 }).toString(),
};
const h = await home(fake.url, { idp: fake.idp, scim: SCIM });
const d = await daemon(h);
// Another, where groups decide the roles, and nobody owns it yet.
const groupedHome = await home(fake.url, { idp: fake.idp, groups: true });
const grouped = await daemon(groupedHome);
const browser: Browser = await chromium.launch();
const visible = (l: Locator) => l.waitFor({ state: "visible", timeout: 10_000 });
const cspViolations: string[] = [];

beforeAll(async () => {
  expect([d.up, grouped.up]).toEqual([true, true]);
  await d.claim("owner", "correct horse");
});
afterAll(async () => {
  await browser.close();
  await Promise.all([d.stop(), grouped.stop()]);
  await fake.stop();
  removeTempDirs();
});

// Each person in a browser of their own, with nobody signed in.
const inBrowser = async (run: (p: Page, context: BrowserContext) => Promise<void>) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await context.newPage();
  p.on("console", (m) => {
    if (/Content[- ]Security[- ]Policy/i.test(m.text())) cspViolations.push(m.text());
  });
  await run(p, context).finally(() => context.close());
};
const button = (p: Page) => p.getByRole("link", { name: "Sign in with Halden ID" });
// On the fake provider's page, `groups` instead of those the person has there.
const signIn = async (p: Page, as = "Sign in as lena", groups?: string) => {
  await button(p).click();
  const person = p.locator("form").filter({ has: p.getByRole("button", { name: as }) });
  if (groups !== undefined) await person.getByLabel("groups").fill(groups);
  await person.getByRole("button").click();
};
const whoIs = async (context: BrowserContext, at = d.url): Promise<unknown> =>
  (await (await context.request.get(`${at}/oauth/status`)).json()).user;
const passwordSignIn = async (p: Page) => {
  await p.getByLabel("Username").fill("owner");
  await p.getByLabel("Password").fill("correct horse");
  await p.keyboard.press("Enter");
};

test("the button signs someone new in as a viewer, on the page they came for; the next time finds them", async () => {
  for (const _ of ["first", "second"])
    await inBrowser(async (p, context) => {
      await p.goto(`${d.url}/library`);
      await signIn(p);
      await p.waitForURL(`${d.url}/library`);
      await visible(p.getByRole("button", { name: "Your account" }));
      expect(await whoIs(context)).toEqual({ name: "lena", role: "viewer" });
    });
  await d.asUser("owner", "correct horse", "users:read");
  const users = await d.api<{ name: string; provider?: string }[]>("/api/users");
  expect(Object.fromEntries(users.map((u) => [u.name, u.provider]))).toEqual({ owner: undefined, lena: "Halden ID" });
});

test("a refusal at the provider is explained on the login page, and either way in still leads on", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/library`);
    await signIn(p, "Do not sign in");
    await visible(p.getByRole("alert").filter({ hasText: "You weren’t signed in with Halden ID." }));
    await signIn(p);
    await p.waitForURL(`${d.url}/library`);
  });
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/library`);
    await signIn(p, "Do not sign in");
    await visible(p.getByRole("alert"));
    await passwordSignIn(p);
    await p.waitForURL(`${d.url}/library`);
  });
});

test("an error code the page does not know gets the general text, and is not shown", async () => {
  await inBrowser(async (p) => {
    for (const code of ["call-555-0100", "toString", "<b>hi</b>"]) {
      await p.goto(`${d.url}/login?${new URLSearchParams({ error: code })}`);
      await visible(p.getByRole("alert").filter({ hasText: "Signing in with Halden ID didn’t work." }));
      expect(await p.locator("body").innerText()).not.toContain(code);
    }
  });
});

test("what went wrong at the provider is read out with the first field, and gives way to a wrong password", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/login?error=unavailable&return=%2F`);
    const reason = "Signing in with Halden ID isn’t possible right now.";
    await visible(p.getByRole("alert").filter({ hasText: reason }));
    const name = p.getByRole("textbox", { name: "Username", description: new RegExp(`^${reason}`) });
    await visible(name);
    // Said once: a reload does not bring it back.
    expect(new URL(p.url()).search).toBe("?return=%2F");
    await name.fill("owner");
    await p.getByLabel("Password").fill("wrong");
    await p.keyboard.press("Enter");
    await visible(p.getByRole("alert").filter({ hasText: "Wrong username or password" }));
    expect(await p.getByRole("alert").count()).toBe(1);
  });
});

test("a long provider name is cut inside the card, on a phone too", async () => {
  await inBrowser(async (p) => {
    await p.route("**/oauth/status", (route) =>
      route.fulfill({ json: { claimable: false, user: null, provider: "The Halden Family Identity Service" } }),
    );
    for (const width of [390, 320]) {
      await p.setViewportSize({ width, height: 800 });
      await p.goto(`${d.url}/login`);
      await visible(p.getByRole("link", { name: "Sign in with The Halden Family Identity Service" }));
      const card = await p.locator("form").evaluate((el) => el.clientWidth);
      expect(card).toBeLessThanOrEqual(width - 48);
    }
  });
});

test("the keyboard goes from username to password to Sign in to the provider's button", async () => {
  await inBrowser(async (p) => {
    await p.goto(d.url);
    await visible(button(p));
    const focused = () =>
      p.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
    const order = [await focused()];
    for (const _ of [1, 2, 3]) {
      await p.keyboard.press("Tab");
      order.push(await focused());
    }
    expect(order).toEqual(["Username", "Password", "Sign in", "Sign in with Halden ID"]);
  });
});

test("a TV is approved by someone who first has to sign in at the provider", async () => {
  const asked = await fetch(`${d.url}/oauth/device_authorization`, {
    method: "POST",
    body: new URLSearchParams({ client_id: "skoop-tv", device_id: "tv-e2e-1", device_name: "Living room" }),
  });
  const tv: { device_code: string; user_code: string } = await asked.json();
  await inBrowser(async (p) => {
    // The daemon tells the page of a waiting TV, by part of its code; that may well come first.
    await p.route(/\/oauth\/device\?/, async (route) => {
      await Bun.sleep(1500);
      await route.continue();
    });
    await p.goto(`${d.url}/activate?code=${tv.user_code}`);
    await signIn(p);
    await p.waitForURL(/\/activate\?code=/);
    await visible(p.getByText("Living room").first());
    await p.getByRole("button", { name: "Sign in" }).click();
    await visible(p.getByText("The TV signs in within a few seconds."));
  });
  const token = await fetch(`${d.url}/oauth/token`, {
    method: "POST",
    body: new URLSearchParams({
      client_id: "skoop-tv",
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: tv.device_code,
    }),
  });
  expect(token.status).toBe(200);
});

test("an MCP client is approved by someone who first has to sign in at the provider", async () => {
  await inBrowser(async (p) => {
    const redirect = "http://127.0.0.1:43211/callback";
    await p.route(`${redirect}**`, (route) => route.fulfill({ body: "back at the client" }));
    const request = new URLSearchParams({
      response_type: "code",
      client_id: "https://mcp.example/client.json",
      redirect_uri: redirect,
      scope: "library:read",
      state: "s",
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
      resource: `${d.url}/mcp`,
    });
    await p.goto(`${d.url}/oauth/authorize?${request}`);
    await signIn(p);
    await visible(p.getByText("Fake MCP Client wants to use Skoop as you"));
    await p.getByRole("button", { name: "Approve" }).click();
    await p.waitForURL((u) => u.href.startsWith(redirect));
    expect([...new URL(p.url()).searchParams.keys()].toSorted()).toEqual(["code", "iss", "state"]);
  });
});

test("Settings › Users says who signs in at the provider, and that removing them is not for good", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/settings/users`);
    await passwordSignIn(p);
    const row = p.getByRole("listitem").filter({ hasText: "lena" });
    await visible(row.getByText("Signs in with Halden ID"));
    expect(await p.getByText("Signs in with Halden ID").count()).toBe(1);
    await row.getByRole("button", { name: "Remove lena" }).click();
    await visible(p.getByText("They can come back as a new viewer for as long as they have an account at Halden ID."));
  });
});

test("Settings › Users turns someone off, who is out at once and told why at the provider's sign-in, and on again", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/settings/users`);
    await passwordSignIn(p);
    const row = p.getByRole("listitem").filter({ hasText: "lena" });
    const onOff = row.getByRole("switch", { name: "lena can use Skoop" });
    await visible(onOff);
    await inBrowser(async (theirs, context) => {
      await theirs.goto(d.url);
      await signIn(theirs);
      await visible(theirs.getByRole("button", { name: "Your account" }));
      await onOff.click();
      await visible(row.getByText("Turned off"));
      expect(await whoIs(context)).toBe(null);
      await theirs.goto(d.url);
      await signIn(theirs);
      await visible(theirs.getByRole("alert").filter({ hasText: "Your account here is turned off" }));
      await onOff.click();
      await visible(row.getByText("Signs in with Halden ID"));
      await signIn(theirs);
      await visible(theirs.getByRole("button", { name: "Your account" }));
    });
  });
});

test("Settings › General links one's own account with the password, and unlinks it again", async () => {
  await inBrowser(async (p, context) => {
    await p.goto(`${d.url}/settings`);
    await passwordSignIn(p);
    const link = async (password: string) => {
      await p.getByRole("button", { name: "Link Halden ID" }).click();
      await p.getByLabel("Your Skoop password").fill(password);
      await p.getByRole("button", { name: "Continue to Halden ID" }).click();
    };
    await link("wrong horse");
    await visible(p.getByRole("alert").filter({ hasText: "Wrong password" }));
    await p.keyboard.press("Escape");
    // Lena signs in here by herself.
    await link("correct horse");
    await p.getByRole("button", { name: "Sign in as lena" }).click();
    await visible(p.getByRole("alert").filter({ hasText: "already signs in here as another user" }));
    await link("correct horse");
    await p.getByRole("button", { name: "Sign in as omar" }).click();
    const done = p.getByRole("status").filter({ hasText: "Linked. You can now sign in with Halden ID." });
    await visible(done);
    expect((await done.boundingBox())?.y).toBeLessThan(800);
    expect(new URL(p.url()).pathname + new URL(p.url()).search).toBe("/settings");
    await visible(p.getByText("Linked with omar at Halden ID"));
    await inBrowser(async (other, elsewhere) => {
      await other.goto(d.url);
      await signIn(other, "Sign in as omar");
      await visible(other.getByRole("button", { name: "Your account" }));
      expect(await whoIs(elsewhere)).toEqual({ name: "owner", role: "owner" });

      await p.getByRole("button", { name: "Unlink" }).click();
      await p.getByLabel("Your Skoop password").fill("correct horse");
      await p.getByRole("dialog").getByRole("button", { name: "Unlink" }).click();
      await visible(p.getByRole("button", { name: "Link Halden ID" }));
      expect([await whoIs(context), await whoIs(elsewhere)]).toEqual([{ name: "owner", role: "owner" }, null]);
    });
  });
  await inBrowser(async (p) => {
    await p.goto(`${d.url}/settings`);
    await signIn(p);
    await visible(p.getByText("Halden ID is your only way in."));
    expect(await p.getByRole("button", { name: "Unlink" }).count()).toBe(0);
  });
});

test("signing out at the provider ends that browser here, or all of them and the TV", async () => {
  const signOut = (who: string, how: "here" | "everywhere") =>
    inBrowser(async (p) => {
      await p.goto(`${fake.idp.issuer}/sessions`);
      const row = p.locator("form").filter({ hasText: who }).last();
      await row.getByRole("button", { name: `Sign out ${how}` }).click();
      await visible(p.getByText("answered 200"));
    });
  const tv = async (p: Page) => {
    const post = (path: string, fields: Record<string, string>) =>
      fetch(`${d.url}${path}`, { method: "POST", body: new URLSearchParams({ client_id: "skoop-tv", ...fields }) });
    const asked: { device_code: string; user_code: string } = await (
      await post("/oauth/device_authorization", {})
    ).json();
    await p.goto(`${d.url}/activate?code=${asked.user_code}`);
    await p.getByRole("button", { name: "Sign in" }).click();
    await visible(p.getByText("The TV signs in within a few seconds."));
    const grant_type = "urn:ietf:params:oauth:grant-type:device_code";
    const got: { refresh_token: string } = await (
      await post("/oauth/token", { grant_type, device_code: asked.device_code })
    ).json();
    const held = { token: got.refresh_token };
    return async () => {
      const res = await post("/oauth/token", { grant_type: "refresh_token", refresh_token: held.token });
      const next: { refresh_token?: string } = await res.json();
      Object.assign(held, { token: next.refresh_token ?? held.token });
      return res.status;
    };
  };
  await inBrowser(async (p, context) => {
    await p.goto(d.url);
    await signIn(p);
    await visible(p.getByRole("button", { name: "Your account" }));
    const refresh = await tv(p);
    await inBrowser(async (other, elsewhere) => {
      await other.goto(d.url);
      await signIn(other);
      await visible(other.getByRole("button", { name: "Your account" }));
      // The one that signed in last.
      await signOut("lena", "here");
      expect([await whoIs(elsewhere), await whoIs(context), await refresh()]).toEqual([
        null,
        { name: "lena", role: "viewer" },
        200,
      ]);
      await other.reload();
      await visible(button(other));
    });
    await signOut("lena", "everywhere");
    expect([await whoIs(context), await refresh()]).toEqual([null, 400]);
    await p.reload();
    await visible(button(p));
  });
});

test("SCIM: the provider makes someone, who signs in as them; turned off or removed there, they are out here", async () => {
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${d.url}/scim/v2${path}`, {
      method,
      headers: { authorization: `Bearer ${SCIM.token}`, "content-type": "application/scim+json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: res.status === 204 ? undefined : await res.json() };
  };
  const kai = { userName: "kai", externalId: "person-4" };
  const made = await send("POST", "/Users", kai);
  expect(made.status).toBe(201);
  await inBrowser(async (p) => {
    await p.goto(d.url);
    await passwordSignIn(p);
    // On the home page, where every owner comes by.
    await visible(p.getByRole("region", { name: "Your sign-in provider soon can’t tell Skoop who has left" }));
    await p.goto(`${d.url}/settings/users`);
    const row = p.getByRole("listitem").filter({ hasText: "kai" });
    await visible(row.getByText("Halden ID can turn them off"));
    await inBrowser(async (theirs, context) => {
      await theirs.goto(d.url);
      await signIn(theirs, "Sign in as kai");
      await visible(theirs.getByRole("button", { name: "Your account" }));
      await send("PUT", `/Users/${made.body.id}`, { ...kai, active: false });
      expect(await whoIs(context)).toBe(null);
      await p.reload();
      const onOff = row.getByRole("switch", { name: "kai can use Skoop", description: "Turned off at Halden ID" });
      await visible(onOff);
      expect(await onOff.isDisabled()).toBe(true);
      await send("PUT", `/Users/${made.body.id}`, { ...kai, active: true });
      await theirs.goto(d.url);
      await signIn(theirs, "Sign in as kai");
      await visible(theirs.getByRole("button", { name: "Your account" }));
      expect((await send("DELETE", `/Users/${made.body.id}`)).status).toBe(204);
      expect(await whoIs(context)).toBe(null);
      await theirs.goto(d.url);
      await signIn(theirs, "Sign in as kai");
      await visible(theirs.getByRole("alert").filter({ hasText: "Your account here is turned off" }));
    });
  });
  expect(d.logs()).not.toContain(SCIM.token);
});

test("groups: the claim page offers the provider, and one of the owners' group takes the install there", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${grouped.url}/claim`);
    await visible(p.getByText("or sign in with Halden ID if your groups there make you one"));
    await signIn(p, "Do not sign in");
    await visible(p.getByRole("alert").filter({ hasText: "You weren’t signed in with Halden ID." }));
    await visible(p.getByText("Claim this Skoop"));
  });
  await inBrowser(async (p, context) => {
    await p.goto(grouped.url);
    await signIn(p, "Sign in as ines");
    await p.waitForURL(`${grouped.url}/`);
    await visible(p.getByRole("button", { name: "Your account" }));
    expect(await whoIs(context, grouped.url)).toEqual({ name: "ines", role: "owner" });
  });
  await inBrowser(async (p) => {
    await p.goto(grouped.url);
    await visible(p.getByRole("heading", { name: "Sign in", exact: true }));
  });
});

test("groups: the ones someone is in decide their role, and without any they are out, everywhere", async () => {
  await inBrowser(async (tv, elsewhere) => {
    await tv.goto(grouped.url);
    await signIn(tv, "Sign in as omar");
    await visible(tv.getByRole("button", { name: "Your account" }));
    expect(await whoIs(elsewhere, grouped.url)).toEqual({ name: "omar", role: "manager" });
    await inBrowser(async (p, context) => {
      await p.goto(grouped.url);
      await signIn(p, "Sign in as omar", "");
      await visible(p.getByRole("alert").filter({ hasText: "give your account access to Skoop" }));
      expect(await whoIs(context, grouped.url)).toBe(null);
    });
    expect(await whoIs(elsewhere, grouped.url)).toBe(null);
    await tv.reload();
    await tv.waitForURL(/\/login/);
  });
  await inBrowser(async (p) => {
    await p.goto(grouped.url);
    await signIn(p, "Sign in as mara");
    await visible(
      p.getByRole("alert").filter({ hasText: "Your account may not be in a group that gives access to Skoop" }),
    );
  });
  expect(grouped.logs()).toContain("auth.oidc.groups_claim");
});

test("groups: Settings › Users shows their role as not the owner's to set, and why", async () => {
  await inBrowser(async (p) => {
    await p.goto(`${grouped.url}/settings/users`);
    await signIn(p, "Sign in as ines");
    const held = async (name: string, description: RegExp) => {
      const row = p.getByRole("listitem").filter({ hasText: name });
      const role = row.getByRole("combobox", { name: `Role of ${name}`, description });
      await visible(role);
      const onOff = row.getByRole("switch", { name: `${name} can use Skoop`, description });
      return [await role.isDisabled(), await onOff.isDisabled(), await onOff.isChecked()];
    };
    expect(await held("ines", /Halden ID groups set the role and who gets in/)).toEqual([true, false, true]);
    // Lost his groups in a test above.
    expect(await held("omar", /Turned off: in no Halden ID group that gives access/)).toEqual([true, true, false]);
    const row = p.getByRole("listitem").filter({ hasText: "omar" });
    await row.getByRole("button", { name: "Remove omar" }).click();
    await visible(
      p.getByText("They can come back only while they are in one of the groups Skoop accepts from Halden ID."),
    );
  });
});

test("skoop claim <owner>, beside a running daemon, lets one who only had the provider in with a password", async () => {
  await inBrowser(async (p, context) => {
    await p.goto(grouped.url);
    await signIn(p, "Sign in as ines");
    await visible(p.getByRole("button", { name: "Your account" }));
    const r = await skoopTyped(
      groupedHome,
      ["claim", "ines"],
      [
        ["New password", "correct horse"],
        ["Once more", "correct horse"],
      ],
    );
    expect([r.code, r.screen]).toEqual([0, expect.stringContaining("ines has a new password")]);
    expect(r.screen + grouped.logs()).not.toContain("correct horse");
    expect(await whoIs(context, grouped.url)).toBe(null);
    await p.reload();
    await p.getByLabel("Username").fill("ines");
    await p.getByLabel("Password").fill("correct horse");
    await p.keyboard.press("Enter");
    await visible(p.getByRole("button", { name: "Your account" }));
    expect(await whoIs(context, grouped.url)).toEqual({ name: "ines", role: "owner" });
  });
});

test("groups: linking is refused where it would raise the role; once linked, an owner sees how far they allow it", async () => {
  await grouped.asUser("ines", "correct horse", "users:write");
  await grouped.api("/api/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "pete", role: "viewer", password: "correct horse" }),
  });
  const enter = async (p: Page, name: string) => {
    await p.getByLabel("Username").fill(name);
    await p.getByLabel("Password").fill("correct horse");
    await p.keyboard.press("Enter");
  };
  await inBrowser(async (p) => {
    await p.goto(`${grouped.url}/settings`);
    await enter(p, "pete");
    const link = async (groups: string) => {
      await p.getByRole("button", { name: "Link Halden ID" }).click();
      await visible(p.getByText("can lower your role here or shut you out, but never raise it"));
      await p.getByLabel("Your Skoop password").fill("correct horse");
      await p.getByRole("button", { name: "Continue to Halden ID" }).click();
      const person = p.locator("form").filter({ has: p.getByRole("button", { name: "Sign in as lena" }) });
      await person.getByLabel("groups").fill(groups);
      await person.getByRole("button").click();
    };
    await link("crew");
    await visible(p.getByRole("alert").filter({ hasText: "Ask an owner to raise your role first" }));
    await link("family");
    await visible(p.getByText("Linked with lena at Halden ID"));
  });
  await inBrowser(async (p) => {
    await p.goto(`${grouped.url}/settings/users`);
    await enter(p, "ines");
    const row = p.getByRole("listitem").filter({ hasText: "pete" });
    const role = row.getByRole("combobox", { description: /Halden ID groups allow up to Viewer/ });
    await visible(role);
    expect(await role.isDisabled()).toBe(false);
    expect(await role.getByRole("option", { disabled: true }).allTextContents()).toEqual(["Manager", "Owner"]);
    await row.getByRole("button", { name: "New password for pete" }).click();
    await visible(p.getByText("Halden ID still signs them in too."));
  });
});

test("nothing the sign-in does trips the page's Content-Security-Policy", () => {
  expect(cspViolations).toEqual([]);
});

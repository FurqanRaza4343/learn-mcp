// The two web pages a person sees while connecting Claude or ChatGPT: sign in, and "allow this app?".
// They are plain HTML with one small script each, so there is no front-end build to maintain.
//
// Every page is served with a strict Content-Security-Policy:
//   - the script and the style only run because they carry this response's random nonce,
//   - the page can talk only to this same site,
//   - nothing can put the page in a frame (so nobody can hide the "Allow" button under a fake page).

const encoder = new TextEncoder();

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function newNonce(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...bytes));
}

function htmlResponse(body: (nonce: string) => string): Response {
	const nonce = newNonce();
	const html = body(nonce);
	return new Response(encoder.encode(html), {
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": [
				"default-src 'none'",
				`script-src 'nonce-${nonce}'`,
				`style-src 'nonce-${nonce}'`,
				"connect-src 'self'",
				"base-uri 'none'",
				"form-action 'none'",
				"frame-ancestors 'none'",
			].join("; "),
			"X-Content-Type-Options": "nosniff",
			"Referrer-Policy": "no-referrer",
			"Cache-Control": "no-store",
		},
	});
}

const styles = `
body{font-family:system-ui,sans-serif;max-width:30rem;margin:12vh auto;padding:0 1rem;line-height:1.5;color:#1b1b1b}
h1{font-size:1.4rem}
button{font-size:1rem;padding:.6rem 1.1rem;border-radius:.5rem;border:1px solid #1b1b1b;background:#1b1b1b;color:#fff;cursor:pointer}
button.secondary{background:#fff;color:#1b1b1b}
button:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:.75rem;margin-top:1.25rem}
.note{color:#555;font-size:.9rem}
.error{color:#a40000;margin-top:1rem}
label{display:block;margin-top:.9rem}
input{display:block;width:100%;box-sizing:border-box;font-size:1rem;padding:.55rem;margin-top:.25rem;border:1px solid #888;border-radius:.4rem}
[hidden]{display:none}
`;

// The page reads the signed query string that Better Auth put in the address, and sends back only
// the signed part (named by the ba_param entries) as oauth_query. Better Auth checks the signature
// on the server, so a changed value is refused there. This is what lets the sign-in carry on to the
// original "connect this app" request afterwards.
const signedQueryScript = `
const params = new URLSearchParams(location.search);
const signedNames = new Set(params.getAll("ba_param"));
const signed = new URLSearchParams();
for (const [key, value] of params) {
  if (key === "sig" || key === "ba_param" || signedNames.has(key)) signed.append(key, value);
}
const oauthQuery = signed.toString();
const errorBox = document.getElementById("error");
function showError(message) { errorBox.textContent = message; }
async function postJson(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.error_description || "Something went wrong (" + response.status + ").");
  return data;
}
`;

export function loginPage(): Response {
	return htmlResponse(
		(nonce) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in - Stockroom notes</title><style nonce="${nonce}">${styles}</style></head>
<body>
<h1 id="title">Sign in to Stockroom notes</h1>
<p>An app (such as Claude or ChatGPT) wants to use your notes. Sign in so the server knows which notes are yours.</p>
<form id="form" novalidate>
  <label id="name-row" for="name" hidden>Your name<input id="name" name="name" type="text" autocomplete="name" maxlength="100"></label>
  <label for="email">E-mail address<input id="email" name="email" type="email" autocomplete="email" required maxlength="254"></label>
  <label for="password">Password (at least 10 characters)<input id="password" name="password" type="password" autocomplete="current-password" required minlength="10" maxlength="128"></label>
  <div class="row"><button id="submit" type="submit">Sign in</button>
  <button id="switch" type="button" class="secondary">Create an account</button></div>
</form>
<p class="note">Your password is stored only as a salted hash. No e-mail is sent, so the address is not checked.</p>
<p id="error" class="error" role="alert"></p>
<script nonce="${nonce}">${signedQueryScript}
let creating = false;
const nameRow = document.getElementById("name-row");
const password = document.getElementById("password");
function setMode(create) {
  creating = create;
  nameRow.hidden = !create;
  password.autocomplete = create ? "new-password" : "current-password";
  document.getElementById("title").textContent = create ? "Create your Stockroom notes account" : "Sign in to Stockroom notes";
  document.getElementById("submit").textContent = create ? "Create account" : "Sign in";
  document.getElementById("switch").textContent = create ? "I already have an account" : "Create an account";
  showError("");
}
document.getElementById("switch").addEventListener("click", () => setMode(!creating));
document.getElementById("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = document.getElementById("submit");
  const email = document.getElementById("email").value.trim();
  const name = document.getElementById("name").value.trim();
  if (!email || password.value.length < 10 || (creating && !name)) {
    showError(creating ? "Enter your name, an e-mail address and a password of at least 10 characters." : "Enter your e-mail address and your password.");
    return;
  }
  submit.disabled = true;
  showError("");
  try {
    const body = creating
      ? { name, email, password: password.value, callbackURL: "/", oauth_query: oauthQuery }
      : { email, password: password.value, callbackURL: "/", oauth_query: oauthQuery };
    const data = await postJson(creating ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email", body);
    password.value = "";
    if (data.url) location.assign(data.url);
    else showError("You are signed in. Go back to the app that sent you here.");
  } catch (error) {
    showError(error.message);
  } finally {
    submit.disabled = false;
  }
});
</script>
</body></html>`,
	);
}

export type ConsentView = {
	clientName: string;
	company: string | null;
	scopes: string[];
};

export function consentPage(view: ConsentView): Response {
	const company = view.company
		? `the notes of <strong>${escapeHtml(view.company)}</strong> that belong to you`
		: "your notes";
	return htmlResponse(
		(nonce) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Allow access - Stockroom notes</title><style nonce="${nonce}">${styles}</style></head>
<body>
<h1>Allow <strong>${escapeHtml(view.clientName)}</strong> to use your notes?</h1>
<p>This app will be able to read, add and delete ${company}. It cannot see other people's notes.</p>
<p class="note">Permissions asked for: ${escapeHtml(view.scopes.join(", ") || "none")}</p>
<div class="row">
  <button id="allow" type="button">Allow</button>
  <button id="deny" type="button" class="secondary">Deny</button>
</div>
<p id="error" class="error" role="alert"></p>
<script nonce="${nonce}">${signedQueryScript}
async function answer(accept) {
  document.getElementById("allow").disabled = true;
  document.getElementById("deny").disabled = true;
  try {
    const data = await postJson("/api/auth/oauth2/consent", { accept, oauth_query: oauthQuery });
    if (!data.url) throw new Error("The server did not say where to go next.");
    location.assign(data.url);
  } catch (error) {
    showError(error.message);
    document.getElementById("allow").disabled = false;
    document.getElementById("deny").disabled = false;
  }
}
document.getElementById("allow").addEventListener("click", () => answer(true));
document.getElementById("deny").addEventListener("click", () => answer(false));
</script>
</body></html>`,
	);
}

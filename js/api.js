// Calls this app's own /api (server/api.js), plus the current user and log out.

/** fetch() as JSON. Resolves to { res, body }; res is null when the server can't be reached. */
export async function api(method, path, body) {
  try {
    const res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      credentials: "same-origin",
      body: body ? JSON.stringify(body) : undefined,
    });
    return { res, body: await res.json().catch(() => ({})) };
  } catch {
    return { res: null, body: { error: "Can't reach the server. Check your connection and try again." } };
  }
}

/** The logged-in user ({ firstName, lastName, email, isAdmin }) or null. */
export async function currentUser() {
  const { res, body } = await api("GET", "/api/me");
  return res?.ok ? body.user || null : null;
}

export async function logout() {
  await api("POST", "/api/logout");
}

/** Sends the visitor to the login page, coming back here afterwards. */
export function goToLogin() {
  location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
}

/** Fills in the admin name + Log Out button in the top bar. */
export function showAdminBar(user) {
  const bar = document.getElementById("topbar-user");
  if (!bar) return;
  bar.querySelector("[data-admin-name]").textContent = `${user.firstName} ${user.lastName}`;
  bar.hidden = false;
  bar.querySelector("[data-logout]").addEventListener("click", async () => {
    await logout();
    location.href = "/login.html";
  });
}

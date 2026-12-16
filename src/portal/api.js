import { getApiRoot } from "../apiRoot";

const KEY = "jrco.portal.session";

export function getSession() {
  try {
    return localStorage.getItem(KEY) || "";
  } catch (_) {
    return "";
  }
}

export function setSession(token) {
  try {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  } catch (_) {}
}

export class PortalApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  const session = getSession();
  // "Portal" scheme so it never collides with the shop app's Bearer login.
  if (session) headers.Authorization = `Portal ${session}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${getApiRoot()}/portal/${path}`, {
      method,
      headers,
      credentials: "omit",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (_) {
    throw new PortalApiError("Can't reach JR & Co. right now. Check your connection and try again.", 0);
  }
  let data = {};
  try {
    data = await res.json();
  } catch (_) {}
  if (!res.ok || data.ok === false) {
    if (res.status === 401) setSession("");
    throw new PortalApiError(data.error || "Something went wrong. Try again in a minute.", res.status);
  }
  return data;
}

/** Send one file (multipart) to a portal route. onProgress(0..1) while it goes up. */
export function apiUpload(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${getApiRoot()}/portal/${path}`);
    const session = getSession();
    if (session) xhr.setRequestHeader("Authorization", `Portal ${session}`);
    xhr.setRequestHeader("Accept", "application/json");
    if (xhr.upload && onProgress) xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300 && data.ok !== false) resolve(data);
      else {
        if (xhr.status === 401) setSession("");
        reject(new PortalApiError(data.error || "That file didn't go up. Try again.", xhr.status));
      }
    };
    xhr.onerror = () => reject(new PortalApiError("Can't reach JR & Co. right now. Check your connection and try again.", 0));
    const fd = new FormData();
    fd.append("file", file, file.name || "file");
    xhr.send(fd);
  });
}

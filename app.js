/* Eso Es de Mi Época — app web para el móvil.
 * Escanea el QR de una carta, reproduce la canción sin mostrarla y deja revelarla al final.
 * Música: Spotify (canción entera, vía Spotify Connect) o Deezer (fragmento de 30 s).
 */
"use strict";

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d = null) { try { const v = localStorage.getItem("tm." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem("tm." + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem("tm." + k); },
};

const SCOPES = "user-read-playback-state user-modify-playback-state";
const audio = $("#audio");
let current = null;      // { card, meta, engine: 'spotify'|'preview', uri, preview }
let playingState = false;

// ------------------------------------------------------------------ utilidades
function toast(msg, ms = 2800) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function show(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
}
function b64urlToText(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomString(n) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return Array.from(a, (x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"[x % 62]).join("");
}
function yearOf(d) { const m = /^(\d{4})/.exec(d || ""); return m && m[1] !== "0000" ? m[1] : ""; }
function redirectUri() { return location.origin + location.pathname.replace(/index\.html$/, ""); }
function getMode() { return store.get("mode", "preview"); }

// ------------------------------------------------------------------ leer el QR de una carta
function parseCode(text) {
  text = (text || "").trim();
  if (!text) return null;
  // Formato propio (modo «App móvil» del generador): ...#c=<base64url(JSON)>
  let m = /[#&?]c=([A-Za-z0-9_-]+)/.exec(text);
  if (m) {
    try {
      const o = JSON.parse(b64urlToText(m[1]));
      return { spotify: o.s || "", deezer: o.d ? String(o.d) : "", artist: o.a || "", title: o.t || "", year: o.y || "" };
    } catch { /* sigue probando */ }
  }
  m = /[#&?]s=([A-Za-z0-9]{22})/.exec(text) || /open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/.exec(text)
    || /spotify:track:([A-Za-z0-9]{22})/.exec(text);
  if (m) return { spotify: m[1] };
  m = /[#&?]d=(\d+)/.exec(text) || /deezer\.com\/(?:[a-z]{2}\/)?track\/(\d+)/.exec(text);
  if (m) return { deezer: m[1] };
  m = /music\.youtube\.com\/search\?q=([^&#]+)/.exec(text) || /open\.spotify\.com\/search\/([^?#]+)/.exec(text)
    || /deezer\.com\/(?:[a-z]{2}\/)?search\/([^?#]+)/.exec(text);
  if (m) return { query: decodeURIComponent(m[1].replace(/\+/g, " ")) };
  if (/link\.deezer\.com|deezer\.page\.link/.test(text))
    return { error: "Los enlaces cortos de Deezer no se pueden leer aquí. Genera las tarjetas con el modo «App móvil»." };
  return null;
}

// ------------------------------------------------------------------ Deezer (JSONP, sin cuenta)
function jsonp(url) {
  return new Promise((resolve, reject) => {
    const cb = "dz" + Date.now() + Math.floor(Math.random() * 1e6);
    const s = document.createElement("script");
    const timer = setTimeout(() => { done(); reject(new Error("Deezer no responde. ¿Hay conexión a internet?")); }, 12000);
    function done() { clearTimeout(timer); delete window[cb]; s.remove(); }
    window[cb] = (d) => { done(); d && d.error ? reject(new Error(d.error.message || "Error de Deezer")) : resolve(d); };
    s.onerror = () => { done(); reject(new Error("No se pudo conectar con Deezer.")); };
    s.src = url + (url.includes("?") ? "&" : "?") + "output=jsonp&callback=" + cb;
    document.head.appendChild(s);
  });
}
async function deezerTrack(id) {
  const t = await jsonp(`https://api.deezer.com/track/${encodeURIComponent(id)}`);
  return { artist: t.artist?.name || "", title: t.title_short || t.title || "", year: yearOf(t.release_date || t.album?.release_date),
           preview: t.preview || "", source: "Deezer" };
}
async function deezerFind(artist, title) {
  const tries = [`artist:"${artist}" track:"${title}"`, `${artist} ${title}`];
  for (const q of tries) {
    const r = await jsonp(`https://api.deezer.com/search?limit=5&q=${encodeURIComponent(q)}`);
    const t = (r.data || []).find((x) => x.preview);
    if (t) return { artist: t.artist?.name || artist, title: t.title_short || t.title || title, year: "", preview: t.preview,
                    source: "Deezer", deezer: String(t.id) };
  }
  throw new Error("Deezer no tiene un fragmento de esta canción.");
}

// ------------------------------------------------------------------ Spotify (PKCE + Web API)
const sp = {
  get connected() { return !!store.get("sp_refresh") && !!store.get("client_id"); },

  async connect() {
    const cid = ($("#clientId").value || "").trim();
    if (!/^[A-Za-z0-9]{20,40}$/.test(cid)) { toast("Ese Client ID no parece válido."); return; }
    store.set("client_id", cid);
    const verifier = randomString(64), state = randomString(16);
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    store.set("pkce", { verifier, state });
    location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
      client_id: cid, response_type: "code", redirect_uri: redirectUri(), code_challenge_method: "S256",
      code_challenge: challenge, scope: SCOPES, state,
    });
  },

  async finishLogin(params) {
    const p = store.get("pkce");
    store.del("pkce");
    history.replaceState(null, "", redirectUri());
    if (params.get("error")) { toast(params.get("error") === "access_denied" ? "Has cancelado el permiso." : "Spotify: " + params.get("error")); return; }
    if (!p || params.get("state") !== p.state) { toast("La respuesta de Spotify no coincide. Inténtalo otra vez."); return; }
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: params.get("code"), redirect_uri: redirectUri(),
                                  client_id: store.get("client_id"), code_verifier: p.verifier }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = d.error_description || d.error || r.status;
      toast(/redirect/i.test(msg) ? "Añade la Redirect URI exacta en tu app de Spotify." : "Spotify: " + msg, 5000);
      return;
    }
    this.save(d);
    store.set("mode", "spotify");
    toast("¡Spotify conectado!");
  },

  save(d) {
    store.set("sp_access", d.access_token);
    store.set("sp_expires", Date.now() + (d.expires_in || 3600) * 1000 - 60000);
    if (d.refresh_token) store.set("sp_refresh", d.refresh_token);
  },

  logout() { ["sp_access", "sp_expires", "sp_refresh", "device"].forEach(store.del); },

  async token(force = false) {
    if (!force && store.get("sp_access") && Date.now() < store.get("sp_expires", 0)) return store.get("sp_access");
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: store.get("sp_refresh"), client_id: store.get("client_id") }),
    });
    if (!r.ok) { this.logout(); throw Object.assign(new Error("La sesión de Spotify ha caducado. Vuelve a conectarla en Ajustes."), { code: "AUTH" }); }
    this.save(await r.json());
    return store.get("sp_access");
  },

  async api(path, opts = {}, retry = true) {
    const r = await fetch("https://api.spotify.com/v1" + path, {
      ...opts, headers: { Authorization: "Bearer " + (await this.token()), "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    if (r.status === 401 && retry) { await this.token(true); return this.api(path, opts, false); }
    if (r.status === 204 || r.status === 202) return null;
    const d = await r.json().catch(() => null);
    if (!r.ok) {
      const e = d?.error || {};
      const reason = e.reason || "";
      let msg = e.message || `Error ${r.status}`;
      if (reason === "NO_ACTIVE_DEVICE" || r.status === 404 && /device/i.test(msg)) msg = "NO_DEVICE";
      else if (reason === "PREMIUM_REQUIRED" || /premium/i.test(msg)) msg = "Para reproducir desde otra app, Spotify exige Premium.";
      else if (r.status === 429) msg = "Spotify pide esperar un momento. Vuelve a probar.";
      throw Object.assign(new Error(msg), { code: msg === "NO_DEVICE" ? "NO_DEVICE" : reason });
    }
    return d;
  },

  async track(id) {
    const t = await this.api(`/tracks/${id}`);
    return { artist: (t.artists || []).map((a) => a.name).slice(0, 3).join(", "), title: t.name, year: yearOf(t.album?.release_date),
             uri: t.uri, source: "Spotify" };
  },

  async find(artist, title, query) {
    const q = query || `track:"${title}" artist:"${artist}"`;
    let d = await this.api(`/search?type=track&limit=1&q=${encodeURIComponent(q)}`);
    let t = d?.tracks?.items?.[0];
    if (!t && !query) { d = await this.api(`/search?type=track&limit=1&q=${encodeURIComponent(artist + " " + title)}`); t = d?.tracks?.items?.[0]; }
    if (!t) throw new Error("Spotify no encuentra esta canción.");
    return { artist: t.artists.map((a) => a.name).slice(0, 3).join(", "), title: t.name, year: yearOf(t.album?.release_date),
             uri: t.uri, source: "Spotify" };
  },

  async devices() { return (await this.api("/me/player/devices"))?.devices || []; },

  async pickDevice() {
    const list = await this.devices();
    const pref = store.get("device");
    const d = list.find((x) => x.id === pref) || list.find((x) => x.is_active) || list.find((x) => x.type === "Smartphone") || list[0];
    if (!d) throw Object.assign(new Error("NO_DEVICE"), { code: "NO_DEVICE" });
    return d.id;
  },

  async play(uri, picked) {
    const dev = picked || await this.pickDevice();
    await this.api(`/me/player/play?device_id=${encodeURIComponent(dev)}`, { method: "PUT", body: JSON.stringify({ uris: [uri], position_ms: 0 }) });
    this.device = dev;
  },
  async pause() { await this.api("/me/player/pause", { method: "PUT" }); },
  async resume() { await this.api(`/me/player/play${this.device ? "?device_id=" + this.device : ""}`, { method: "PUT" }); },
};

// ------------------------------------------------------------------ audio (desbloqueo en iPhone)
function silentWav() {
  const n = 800, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true);
  v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return "data:audio/wav;base64," + btoa(String.fromCharCode(...new Uint8Array(buf)));
}
const SILENCE = silentWav();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// En iPhone, el sonido de esta página y la cámara pueden «quitarle» el audio a Spotify (iOS lo pausa).
// En modo Spotify la página no suena nada y se declara «ambient» (mezclable): así no interrumpe a otras apps.
function setAudioSession(type) {
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* Safari antiguo */ }
}
function releasePageAudio() {
  try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch { /* nada */ }
}

function unlockAudio() {
  if (getMode() === "spotify") { setAudioSession("ambient"); return; }   // nada de sonido propio con Spotify
  setAudioSession("playback");
  if (unlockAudio.done) return;
  unlockAudio.done = true;
  audio.src = SILENCE;
  audio.play().then(() => audio.pause()).catch(() => { unlockAudio.done = false; });
}

// ------------------------------------------------------------------ reproducir una carta
function setPlaying(on) {
  playingState = on;
  $("#btnPlayPause").textContent = on ? "❚❚" : "▶";
  $("#btnPlayPause").classList.remove("big-play");
  $("#playRings").classList.toggle("paused", !on);
  if (current?.meta && $("#errorBox").hidden) $("#playTitle").textContent = on ? "Sonando…" : "En pausa";
}
function showError(msg, { openSpotify = false, offerPreview = false } = {}) {
  $("#errorText").textContent = msg;
  $("#btnOpenSpotify").hidden = !openSpotify;
  $("#btnUsePreview").hidden = !offerPreview;
  $("#errorBox").hidden = false;
}

async function handleCode(text, forceEngine) {
  const card = typeof text === "string" ? parseCode(text) : text;
  if (!card) { toast("Este QR no es de una carta de canción."); show("home"); return; }
  if (card.error) { toast(card.error, 5000); show("home"); return; }

  // modo partida: ¿esta carta ya ha salido? (no se dice cuál, para no destripar la canción)
  const key = cardKey(card);
  if (gameActive() && key && (game.played || []).includes(key) && !forceEngine) {
    if (!confirm("¡Esta carta ya ha salido en esta partida!\n\n¿Quieres ponerla igualmente? (Cancelar = escanear otra)")) {
      startScan();
      return;
    }
  }
  audio.pause();
  current = { card, key };
  show("playing");
  $("#reveal").hidden = true;
  $("#errorBox").hidden = true;
  $("#btnReveal").textContent = "Revelar canción";
  $("#playTitle").textContent = "Cargando…";
  $("#playSub").textContent = "";
  $("#judge").hidden = true;
  if (typeof stopTimer === "function") stopTimer();
  setPlaying(false);

  let engine = forceEngine || getMode();
  if (engine === "spotify" && !sp.connected) {
    engine = "preview";
    toast("Spotify no está conectado: uso fragmentos de 30 s.");
  }
  current.engine = engine;

  try {
    if (engine === "spotify") {
      releasePageAudio();
      setAudioSession("ambient");
      const settled = sleep(Date.now() - (stopScan.at || 0) < 1500 ? 900 : 150);
      await sp.token();                         // antes de pedir en paralelo, para no renovar la sesión dos veces
      const picked = sp.pickDevice(); picked.catch(() => {});
      let meta;
      if (card.spotify) meta = await sp.track(card.spotify);
      else if (card.artist) meta = await sp.find(card.artist, card.title);
      else if (card.deezer) { const dz = await deezerTrack(card.deezer); meta = await sp.find(dz.artist, dz.title); }
      else meta = await sp.find("", "", card.query);
      current.meta = meta;
      // La cámara acaba de apagarse: iOS tarda un momento en soltar el modo «grabar». Esperamos, mandamos la
      // canción a Spotify y comprobamos que de verdad suena; si iOS la ha pausado, se vuelve a pedir.
      $("#playSub").textContent = "Mandando la canción a Spotify…";
      await settled;
      await sp.play(meta.uri, await picked);
      let playing = false;
      for (let i = 0; i < 3 && !playing; i++) {
        await sleep(1200);
        const st = await sp.api("/me/player").catch(() => null);
        playing = !!st?.is_playing && st?.item?.uri === meta.uri;
        if (!playing) await (st?.item?.uri === meta.uri ? sp.resume() : sp.play(meta.uri)).catch(() => {});
      }
      setPlaying(true);
      $("#playTitle").textContent = "Sonando…";
      $("#playSub").textContent = "¿De qué año es?";
      if (!playing) {
        showError("Spotify ha recibido la canción pero el iPhone la ha pausado. Pulsa ▶ para reanudarla "
          + "(o abre Spotify un momento y vuelve).", { openSpotify: true });
        setPlaying(false);
      }
    } else {
      let meta;
      if (card.deezer) meta = await deezerTrack(card.deezer);
      if (!meta?.preview) {
        let artist = card.artist, title = card.title;
        if (!artist && card.spotify) {
          if (!sp.connected) throw new Error("Esta carta solo tiene un enlace de Spotify. Conecta Spotify en Ajustes o "
            + "genera las tarjetas con el modo «App móvil».");
          const s = await sp.track(card.spotify); artist = s.artist; title = s.title;
        }
        meta = artist ? await deezerFind(artist, title) : await deezerFind("", card.query);
      }
      current.meta = meta;
      audio.src = meta.preview;
      $("#playTitle").textContent = "Sonando…";
      $("#playSub").textContent = "Fragmento de 30 s · ¿De qué año es?";
      try {
        await audio.play();
      } catch {
        // iOS: sin un toque del usuario no deja sonar
        $("#playTitle").textContent = "Lista";
        $("#playSub").textContent = "Toca para escuchar";
        $("#btnPlayPause").textContent = "▶  Escuchar";
        $("#btnPlayPause").classList.add("big-play");
      }
    }
    remember(card, current.meta);   // historial y cartas ya salidas
    if (card.free && current.meta) fixYearLater(card, current.meta);   // sin carta: año original (MusicBrainz)
    gameTurnStart();          // modo partida: turno, temporizador y «Acertó / Falló»
  } catch (e) {
    $("#playTitle").textContent = "No se pudo reproducir";
    if (e.code === "NO_DEVICE") {
      showError("No encuentro ningún Spotify abierto. Abre la app de Spotify en este móvil (o en tu altavoz), vuelve aquí y pulsa Reintentar.",
                { openSpotify: true, offerPreview: true });
    } else {
      showError(e.message || String(e), { offerPreview: engine === "spotify" });
    }
  }
}

// ------------------------------------------------------------------ escáner
let stream = null, scanTimer = null, scanWatch = null;

// Lector rápido (zxing en un hilo aparte). Se prepara al abrir la app; si el móvil no puede usarlo, queda jsQR.
const reader = { worker: null, ready: false, id: 0, wait: null };
try {
  const w = new Worker("qr-worker.js");
  w.onmessage = ({ data }) => {
    if (data.ready) reader.ready = true;
    else if (data.fail) { reader.ready = false; w.terminate(); }
    else if (reader.wait?.id === data.id) { const r = reader.wait; reader.wait = null; r.done(data.text); }
  };
  w.onerror = () => { reader.ready = false; reader.wait?.done(""); reader.wait = null; };
  reader.worker = w;
} catch { /* sin Worker: jsQR */ }
function decodeQR(img) {
  if (!reader.ready) return Promise.resolve(jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data || "");
  return new Promise((done) => {
    reader.wait = { id: ++reader.id, done };
    reader.worker.postMessage({ id: reader.id, buf: img.data.buffer, w: img.width, h: img.height }, [img.data.buffer]);
  });
}
// Enfoque continuo y zoom 2×: el QR se lee sin acercar tanto el móvil (de muy cerca, la cámara no enfoca)
async function tuneCamera(track) {
  try {
    const c = track.getCapabilities?.() || {};
    if (c.focusMode?.includes?.("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
    if (c.zoom?.max >= 2) await track.applyConstraints({ advanced: [{ zoom: 2 }] });
  } catch { /* esta cámara no deja */ }
}
// Al plegar o abrir el iPhone Duo (o al volver de otra app) iOS puede cortar la cámara: si la imagen se queda quieta, se
// vuelve a abrir sola. Como mucho dos veces seguidas, para no insistir si de verdad no hay cámara.
function watchCamera(video, mine) {
  clearInterval(scanWatch);
  let last = -1, since = Date.now(), good = false;
  scanWatch = setInterval(() => {
    if (stream !== mine) { clearInterval(scanWatch); return; }
    if (document.hidden) { since = Date.now(); return; }
    const tr = mine.getVideoTracks()[0], alive = tr && tr.readyState === "live" && !tr.muted;
    if (alive && video.currentTime !== last) {
      if (last > 0 && !good) { good = true; watchCamera.tries = 0; }
      last = video.currentTime; since = Date.now(); return;
    }
    if (video.paused) video.play().catch(() => {});
    if (Date.now() - since < 2500) return;
    clearInterval(scanWatch);
    stopScan();
    if ((watchCamera.tries = (watchCamera.tries || 0) + 1) <= 2) startScan();
    else { watchCamera.tries = 0; show("home"); toast("La cámara se ha parado. Pulsa «Escanear carta» otra vez.", 5000); }
  }, 500);
}
async function startScan() {
  unlockAudio();
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("La cámara solo funciona si abres la app desde su dirección https.", 5000); return;
  }
  show("scanner");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e) {
    show("home");
    toast(e.name === "NotAllowedError"
      ? "Sin permiso para la cámara. Actívalo en Ajustes del iPhone → Safari → Cámara."
      : "No se pudo abrir la cámara.", 5000);
    return;
  }
  const video = $("#video");
  video.srcObject = stream;
  await video.play().catch(() => {});
  const mine = stream;                          // si se cierra o se vuelve a abrir, este bucle termina
  tuneCamera(mine.getVideoTracks()[0]);
  watchCamera(video, mine);
  const canvas = $("#canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  const next = () => {                          // en cuanto hay otra imagen de la cámara, sin esperas
    if (stream !== mine) return;
    if (reader.ready) requestAnimationFrame(tick); else scanTimer = setTimeout(tick, 60);
  };
  const tick = async () => {
    if (stream !== mine) return;
    const W = video.videoWidth, H = video.videoHeight;
    if (video.readyState < 2 || !W || video.currentTime === tick.last) { next(); return; }
    tick.last = video.currentTime;
    // solo el cuadrado central (donde está el marco) y sin reducirlo: el QR conserva todo su detalle
    const side = Math.min(W, H), out = Math.min(side, reader.ready ? 1080 : 600);
    if (canvas.width !== out || canvas.height !== out) { canvas.width = out; canvas.height = out; }
    ctx.drawImage(video, (W - side) / 2, (H - side) / 2, side, side, 0, 0, out, out);
    const text = await decodeQR(ctx.getImageData(0, 0, out, out));
    if (stream !== mine) return;
    if (text) {
      stopScan();
      navigator.vibrate?.(60);
      handleCode(text);
      return;
    }
    next();
  };
  tick();
}
function stopScan() {
  clearTimeout(scanTimer);
  clearInterval(scanWatch);
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stopScan.at = Date.now(); }
  stream = null;
  const v = $("#video");
  v.pause();
  v.srcObject = null;
  v.removeAttribute("src");
  v.load();                                     // suelta del todo la cámara (y el modo «grabar» de iOS)
}

// ------------------------------------------------------------------ ajustes
function refreshUI() {
  const mode = getMode();
  document.querySelectorAll("#modeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  $("#modeHelp").textContent = mode === "spotify"
    ? "Suena la canción entera en tu Spotify (este móvil o un altavoz). Necesita Premium."
    : "Suena un fragmento de 30 s dentro de esta app. No necesita ninguna cuenta.";
  $("#spotifyBox").style.display = "";
  const on = sp.connected;
  $("#spStatus").textContent = on ? "● Conectado" : "No conectado";
  $("#spStatus").classList.toggle("on", on);
  $("#spSetup").hidden = on;
  $("#spConnected").hidden = !on;
  $("#clientId").value = store.get("client_id", "");
  $("#redirectUri").value = redirectUri();
  $("#modeLine").innerHTML = mode === "spotify"
    ? (on ? "Modo: <b>Spotify · canción entera</b>" : "Modo: <b>Spotify</b> · <span style='color:#ff5a5f'>sin conectar</span>")
    : "Modo: <b>fragmentos de 30 s</b>";
}
async function loadDevices() {
  const sel = $("#deviceSel");
  try {
    const list = await sp.devices();
    const pref = store.get("device", "");
    sel.innerHTML = '<option value="">Automático (este móvil o el que esté activo)</option>' +
      list.map((d) => `<option value="${d.id}">${d.name.replace(/</g, "&lt;")} · ${d.type}${d.is_active ? " (activo)" : ""}</option>`).join("");
    sel.value = list.some((d) => d.id === pref) ? pref : "";
    if (!list.length) toast("No hay dispositivos: abre Spotify en el móvil o el altavoz.");
  } catch (e) { toast(e.message); }
}

// ------------------------------------------------------------------ modo partida
// Cada jugador empieza con 1 tarjeta en su línea del tiempo y 2 fichas. Gana quien llega antes a la meta.
let game = store.get("game", null);
let timerInt = null, judged = false;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function saveGame() { store.set("game", game); }
function gameActive() { return !!(game && game.active && game.players.length); }
function ensureGame() { if (!game) game = { players: [], turn: 0, goal: 10, timer: 0, active: false }; }

function renderGame() {
  ensureGame();
  const setup = !gameActive();
  $("#gameSetup").hidden = !setup;
  $("#gameBoard").hidden = setup;
  document.querySelectorAll("#goalSeg button").forEach((b) => b.classList.toggle("on", +b.dataset.v === game.goal));
  document.querySelectorAll("#timerSeg button").forEach((b) => b.classList.toggle("on", +b.dataset.v === game.timer));
  $("#setupList").innerHTML = game.players.map((p, i) =>
    `<div class="player"><span class="pname">${esc(p.name)}</span>
       ${p.cards ? `<span class="muted small">${p.cards} tarj.</span>` : ""}
       <button class="x-btn" data-del="${i}" aria-label="Quitar">✕</button></div>`).join("")
    || '<p class="muted small">Añade a los jugadores (se juega desde 2).</p>';
  $("#goalTxt").textContent = game.goal;
  $("#board").innerHTML = game.players.map((p, i) =>
    `<div class="player ${i === game.turn ? "turn" : ""}">
       <span class="cards">${p.cards}<small>tarjetas</small></span>
       <span class="pname">${i === game.turn ? "▶ " : ""}${esc(p.name)}</span>
       <div class="tokens"><button data-tok="${i}" data-d="-1">−</button><span>🪙 ${p.tokens}</span>
         <button data-tok="${i}" data-d="1">+</button></div></div>`).join("");
  $("#gameBtnText").textContent = gameActive() ? `Partida · turno de ${game.players[game.turn].name}` : "Modo partida";
}

function addPlayer() {
  ensureGame();
  const name = ($("#playerName").value || "").trim();
  if (!name) return;
  if (game.players.length >= 10) { toast("Máximo 10 jugadores."); return; }
  game.players.push({ name, cards: 0, tokens: 2 });
  $("#playerName").value = "";
  saveGame(); renderGame();
}

function startGame() {
  ensureGame();
  if (game.players.length < 1) { toast("Añade al menos un jugador."); return; }
  game.players.forEach((p) => { p.cards = 1; p.tokens = 2; });
  game.turn = 0;
  game.active = true;
  game.played = [];
  saveGame(); renderGame();
  toast(`¡Empieza ${game.players[0].name}! Cada uno pone su primera tarjeta con el año a la vista.`, 4000);
}

function stopTimer() {
  clearInterval(timerInt);
  timerInt = null;
  $("#timer").hidden = true;
  $("#timer").classList.remove("done");
}

function gameTurnStart() {
  if (!gameActive()) { $("#turnChip").hidden = true; $("#judge").hidden = true; return; }
  judged = false;
  const p = game.players[game.turn];
  $("#turnChip").textContent = `Turno de ${p.name} · ${p.cards}/${game.goal} tarjetas`;
  $("#turnChip").hidden = false;
  $("#judgeQ").textContent = `¿${p.name} la ha colocado bien en su línea del tiempo?`;
  $("#judge").hidden = false;
  stopTimer();
  if (game.timer > 0) {
    let left = game.timer;
    const t = $("#timer"), bar = $("#timerBar"), txt = $("#timerTxt");
    t.hidden = false;
    bar.style.transition = "none"; bar.style.width = "100%";
    txt.textContent = `${left} s`;
    requestAnimationFrame(() => { bar.style.transition = ""; });
    timerInt = setInterval(() => {
      left -= 1;
      bar.style.width = `${Math.max(0, left) / game.timer * 100}%`;
      txt.textContent = left > 0 ? `${left} s` : "¡Tiempo!";
      if (left <= 0) {
        clearInterval(timerInt); timerInt = null;
        t.classList.add("done");
        navigator.vibrate?.([200, 100, 200]);
      }
    }, 1000);
  }
}

function judgeTurn(hit) {
  if (!gameActive() || judged) return;
  judged = true;
  stopTimer();
  const p = game.players[game.turn];
  if (hit) p.cards += 1;
  $("#judge").hidden = true;
  if (p.cards >= game.goal) {
    game.active = false;
    saveGame(); renderGame();
    $("#winnerTxt").textContent = `¡${p.name} gana con ${p.cards} tarjetas!`;
    $("#winner").hidden = false;
    navigator.vibrate?.([100, 60, 100, 60, 300]);
    return;
  }
  game.turn = (game.turn + 1) % game.players.length;
  saveGame(); renderGame();
  const next = game.players[game.turn].name;
  $("#turnChip").textContent = `Ahora le toca a ${next}`;
  toast(hit ? `¡Bien! ${p.name} tiene ${p.cards}. Le toca a ${next}.` : `Fallo. Le toca a ${next}.`);
}

$("#btnGame").addEventListener("click", () => { renderGame(); show("game"); });
$("#btnGameClose").addEventListener("click", () => { renderGame(); show("home"); });
$("#btnAddPlayer").addEventListener("click", addPlayer);
$("#playerName").addEventListener("keydown", (e) => { if (e.key === "Enter") addPlayer(); });
$("#setupList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-del]"); if (!b) return;
  game.players.splice(+b.dataset.del, 1); saveGame(); renderGame();
});
$("#goalSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; ensureGame(); game.goal = +b.dataset.v; saveGame(); renderGame();
});
$("#timerSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; ensureGame(); game.timer = +b.dataset.v; saveGame(); renderGame();
});
$("#btnStartGame").addEventListener("click", startGame);
$("#board").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tok]"); if (!b) return;
  const p = game.players[+b.dataset.tok];
  p.tokens = Math.max(0, Math.min(5, p.tokens + +b.dataset.d));
  saveGame(); renderGame();
});
$("#btnPlayTurn").addEventListener("click", startScan);
$("#btnEndGame").addEventListener("click", () => {
  if (!confirm("¿Terminar la partida? Se borra el marcador.")) return;
  game.active = false; saveGame(); stopTimer(); renderGame();
});
$("#btnHit").addEventListener("click", () => judgeTurn(true));
$("#btnMiss").addEventListener("click", () => judgeTurn(false));
$("#btnWinnerOk").addEventListener("click", () => { $("#winner").hidden = true; renderGame(); show("game"); });

// ------------------------------------------------------------------ historial y cartas ya salidas
function normTxt(t) { return (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, ""); }
function cardKey(card) {
  if (!card) return "";
  if (card.spotify) return "s:" + card.spotify;
  if (card.deezer) return "d:" + card.deezer;
  if (card.artist || card.title) return "t:" + normTxt(card.artist) + "|" + normTxt(card.title);
  return card.query ? "q:" + normTxt(card.query) : "";
}
function remember(card, meta) {
  const key = cardKey(card);
  if (gameActive() && key) {
    game.played = game.played || [];
    if (!game.played.includes(key)) game.played.push(key);
    saveGame();
  }
  const h = store.get("history", []);
  h.unshift({ k: key, a: meta?.artist || card.artist || "", t: meta?.title || card.title || "",
              y: card.year || meta?.year || "", at: Date.now(), g: gameActive() });
  store.set("history", h.slice(0, 300));
}
function renderHistory() {
  const h = store.get("history", []);
  const onlyGame = $("#histGame").classList.contains("on") && gameActive();
  const list = onlyGame ? h.filter((x) => game.played?.includes(x.k)) : h;
  $("#histCount").textContent = `${list.length} canci${list.length === 1 ? "ón" : "ones"}`;
  $("#histList").innerHTML = list.map((x) => `<div class="hist-row"><span class="hy">${esc(x.y || "—")}</span>
      <span class="ht"><b>${esc(x.a)}</b><br><small>${esc(x.t)}</small></span></div>`).join("")
    || '<p class="muted small center">Todavía no ha sonado ninguna canción.</p>';
}
$("#btnHistory").addEventListener("click", () => { renderHistory(); show("history"); });
$("#btnGameHistory").addEventListener("click", () => { $("#histGame").classList.add("on"); renderHistory(); show("history"); });
$("#btnHistClose").addEventListener("click", () => show(gameActive() ? "game" : "home"));
$("#histGame").addEventListener("click", (e) => { e.currentTarget.classList.toggle("on"); renderHistory(); });
$("#btnHistClear").addEventListener("click", () => {
  if (confirm("¿Borrar todo el historial de canciones?")) { store.set("history", []); renderHistory(); }
});

// Año ORIGINAL (MusicBrainz): sin carta impresa no hay año fiable; Deezer/Spotify suelen dar el del recopilatorio.
async function originalYear(artist, title) {
  const a = (artist || "").split(/,| feat\.?| ft\.?| & | y /i)[0].trim();
  const t = (title || "").replace(/\s*[\(\[].*?[\)\]]/g, "").replace(/\s+-\s+.*(remaster|version|edit|mix|live|directo).*/i, "").trim();
  if (!a || !t) return "";
  const esc = (x) => x.replace(/([+\-&|!(){}\[\]^"~*?:\\/])/g, "\\$1");
  const q = `recording:"${esc(t)}" AND artist:"${esc(a)}"`;
  for (let attempt = 0; attempt < 4; attempt++) {            // MusicBrainz a veces responde «ocupado» (503)
    try {
      const r = await fetch(`https://musicbrainz.org/ws/2/recording?fmt=json&limit=50&query=${encodeURIComponent(q)}`);
      if (r.status === 503 || r.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
      if (!r.ok) return "";
      const d = await r.json();
      const na = normTxt(a), nt = normTxt(t);
      const years = (d.recordings || []).filter((x) => x.score >= 80 && normTxt(x.title.replace(/\s*[\(\[].*?[\)\]]/g, "")) === nt
          && normTxt((x["artist-credit"] || []).map((c) => (c.name || "") + (c.joinphrase || "")).join("")).includes(na))
        .map((x) => +yearOf(x["first-release-date"])).filter((y) => y > 1900);
      return years.length ? String(Math.min(...years)) : "";
    } catch { await sleep(1000); }
  }
  return "";
}
// en segundo plano: corrige el año mostrado y el del historial cuando llega la respuesta
async function fixYearLater(card, meta) {
  const y = await originalYear(meta.artist, meta.title);
  if (!y || (meta.year && +y >= +meta.year)) return;
  meta.year = y; meta.source = "MusicBrainz"; card.year = y;
  const h = store.get("history", []);
  const e = h.find((x) => x.k === cardKey(card));
  if (e) { e.y = y; store.set("history", h); }
  if (current?.meta === meta && !$("#reveal").hidden) $("#btnReveal").click(), $("#btnReveal").click();   // refresca
}
// ------------------------------------------------------------------ jugar sin cartas (playlist al azar)
let freeDeck = store.get("freeDeck", null);      // {name, cards:[...], pos}
function freeActive() { return !!(freeDeck && freeDeck.cards?.length); }
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

async function loadDeezerPlaylist(id) {
  const p = await jsonp(`https://api.deezer.com/playlist/${id}`);
  const cards = [];
  let next = `https://api.deezer.com/playlist/${id}/tracks?limit=100`, pages = 0;
  while (next && pages < 10) {
    const d = await jsonp(next);
    for (const t of d.data || []) if (t.id && t.readable !== false)
      cards.push({ deezer: String(t.id), artist: t.artist?.name || "", title: t.title_short || t.title || "" });
    next = d.next; pages++;
  }
  return { name: p.title || "Playlist de Deezer", cards };
}
async function loadSpotifyPlaylist(id) {
  if (!sp.connected) throw new Error("Para usar una playlist de Spotify, conecta Spotify en Ajustes.");
  const p = await sp.api(`/playlists/${id}?fields=name`);
  const cards = [];
  let path = `/playlists/${id}/items?limit=50`;
  for (let i = 0; path && i < 40; i++) {
    const d = await sp.api(path);
    for (const it of d.items || []) {
      const t = it.item || it.track;
      if (t?.id && t.type === "track") cards.push({ spotify: t.id, artist: (t.artists || []).map((a) => a.name).join(", "), title: t.name });
    }
    path = d.next ? d.next.replace("https://api.spotify.com/v1", "") : null;
  }
  return { name: p?.name || "Playlist de Spotify", cards };
}
async function startFree(loader, label) {
  $("#freeStatus").textContent = `Cargando ${label}…`;
  try {
    const { name, cards } = await loader();
    if (!cards.length) throw new Error("Esa playlist no tiene canciones que se puedan reproducir.");
    freeDeck = { name, cards: shuffle(cards), pos: 0 };
    store.set("freeDeck", freeDeck);
    renderFree();
    toast(`«${name}»: ${cards.length} canciones mezcladas. ¡A jugar!`);
  } catch (e) { $("#freeStatus").textContent = e.message || String(e); }
}
function renderFree() {
  const on = freeActive();
  $("#freeDeckBox").hidden = !on;
  if (on) {
    const left = freeDeck.cards.length - freeDeck.pos;
    $("#freeName").textContent = freeDeck.name;
    $("#freeLeft").textContent = `${left} de ${freeDeck.cards.length} canciones por sonar`;
    $("#btnFreeNext").disabled = left <= 0;
  }
  $("#freeStatus").textContent = on ? "" : $("#freeStatus").textContent;
  $("#btnNext").textContent = on && current?.free ? "Siguiente canción" : "Escanear siguiente";
}
function freeNext() {
  if (!freeActive()) return;
  if (freeDeck.pos >= freeDeck.cards.length) { toast("Se han acabado las canciones. Vuelve a mezclar o carga otra playlist."); return; }
  const card = { ...freeDeck.cards[freeDeck.pos++], free: true };
  store.set("freeDeck", freeDeck);
  unlockAudio();
  handleCode(card).then(() => { if (current) current.free = true; renderFree(); });
}
$("#btnFree").addEventListener("click", () => { renderFree(); show("free"); });
$("#btnFreeClose").addEventListener("click", () => show("home"));
$("#btnFreeLoad").addEventListener("click", () => {
  const v = $("#freeInput").value.trim();
  let m = /deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)/.exec(v) || /^(\d{5,})$/.exec(v);
  if (m) return startFree(() => loadDeezerPlaylist(m[1]), "la playlist de Deezer");
  m = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})/.exec(v) || /spotify:playlist:([A-Za-z0-9]{22})/.exec(v);
  if (m) return startFree(() => loadSpotifyPlaylist(m[1]), "la playlist de Spotify");
  if (!v) { $("#freeStatus").textContent = "Pega el enlace de una playlist o escribe qué buscar (p. ej. «éxitos años 80»)."; return; }
  searchFreePlaylists(v);
});
async function searchFreePlaylists(q) {
  $("#freeStatus").textContent = "Buscando playlists…";
  try {
    const r = await jsonp(`https://api.deezer.com/search/playlist?limit=12&q=${encodeURIComponent(q)}`);
    const list = (r.data || []).filter((p) => p.nb_tracks >= 15);
    $("#freeResults").innerHTML = list.map((p) => `<button class="pl-row" data-id="${p.id}">
        <b>${esc(p.title)}</b><small>${p.nb_tracks} canciones</small></button>`).join("")
      || '<p class="muted small">No he encontrado playlists. Prueba con otras palabras.</p>';
    $("#freeStatus").textContent = list.length ? "Elige una playlist:" : "";
  } catch (e) { $("#freeStatus").textContent = e.message; }
}
$("#freeResults").addEventListener("click", (e) => {
  const b = e.target.closest("[data-id]"); if (!b) return;
  $("#freeResults").innerHTML = "";
  startFree(() => loadDeezerPlaylist(b.dataset.id), "la playlist");
});
document.querySelectorAll("#freePresets button").forEach((b) => b.addEventListener("click", () => {
  $("#freeInput").value = b.dataset.q; searchFreePlaylists(b.dataset.q);
}));
$("#btnFreeNext").addEventListener("click", freeNext);
$("#btnFreeShuffle").addEventListener("click", () => {
  if (!freeActive()) return;
  freeDeck.cards = shuffle(freeDeck.cards); freeDeck.pos = 0; store.set("freeDeck", freeDeck); renderFree();
  toast("Mezcladas otra vez.");
});
$("#btnFreeStop").addEventListener("click", () => { freeDeck = null; store.set("freeDeck", null); renderFree(); });

// ------------------------------------------------------------------ compartir la app
// El QR de share-qr.png apunta a esta dirección; si la app se publica en otra, se oculta el QR.
const QR_URL = "https://impresionesartenea.github.io/tarjetas/";
function openShare() {
  const url = redirectUri();
  $("#shareUrl").textContent = url.replace(/^https?:\/\//, "");
  const qrOk = url === QR_URL;
  $("#qrBox").hidden = !qrOk;
  $("#qrHint").hidden = !qrOk;
  $("#btnNativeShare").hidden = !navigator.share;
  show("share");
}
async function copyLink() {
  const url = redirectUri();
  try { await navigator.clipboard.writeText(url); toast("Enlace copiado."); }
  catch {
    const r = document.createRange(); r.selectNodeContents($("#shareUrl"));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    toast("Mantén pulsado el enlace para copiarlo.");
  }
}
async function nativeShare() {
  const url = redirectUri();
  try {
    await navigator.share({ title: "Eso Es de Mi Época", text: "Escanea las cartas y adivina el año de cada canción:", url });
  } catch (e) {
    if (e.name !== "AbortError") copyLink();   // si el usuario cierra el menú no hacemos nada
  }
}

// ------------------------------------------------------------------ eventos
$("#btnShare").addEventListener("click", openShare);
$("#btnShareClose").addEventListener("click", () => show("home"));
$("#btnNativeShare").addEventListener("click", nativeShare);
$("#btnCopyLink").addEventListener("click", copyLink);
$("#btnScan").addEventListener("click", startScan);
$("#btnNext").addEventListener("click", () => (current?.free && freeActive() ? freeNext() : startScan()));
$("#btnScanClose").addEventListener("click", () => { stopScan(); show(current ? "playing" : "home"); });
$("#btnManual").addEventListener("click", () => {
  const t = prompt("Pega el enlace del QR:");
  if (t) { stopScan(); handleCode(t); }
});
$("#btnHome").addEventListener("click", () => show("home"));
$("#btnSettings").addEventListener("click", () => { refreshUI(); show("settings"); if (sp.connected) loadDevices(); });
$("#btnSettingsClose").addEventListener("click", () => { refreshUI(); show("home"); });
$("#modeSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  store.set("mode", b.dataset.mode); refreshUI();
});
$("#btnConnect").addEventListener("click", () => sp.connect().catch((e) => toast(e.message)));
$("#btnDisconnect").addEventListener("click", () => { sp.logout(); store.set("mode", "preview"); refreshUI(); toast("Spotify desconectado."); });
$("#btnDevices").addEventListener("click", loadDevices);
$("#deviceSel").addEventListener("change", (e) => store.set("device", e.target.value));
$("#btnCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(redirectUri()); toast("Copiado."); }
  catch { $("#redirectUri").select(); toast("Selecciónalo y cópialo."); }
});
$("#btnReveal").addEventListener("click", () => {
  const m = current?.meta;
  if (!m) return;
  const r = $("#reveal");
  r.hidden = !r.hidden;
  $("#btnReveal").textContent = r.hidden ? "Revelar canción" : "Ocultar";
  $("#rArtist").textContent = m.artist;
  $("#rTitle").textContent = m.title;
  $("#rYear").textContent = current.card?.free
    ? (m.year ? `Año: ${m.year}` + (m.source === "MusicBrainz" ? " (primer lanzamiento, según MusicBrainz)" : ` (según ${m.source})`) : "Año desconocido")
    : (m.year ? `Año según ${m.source}: ${m.year} · ` : "") + "el año bueno es el del reverso de la carta";
});
$("#btnPlayPause").addEventListener("click", async () => {
  if (!current?.meta) return;
  try {
    if (current.engine === "spotify") {
      if (playingState) { await sp.pause(); setPlaying(false); } else { await sp.resume(); setPlaying(true); $("#errorBox").hidden = true; }
    } else if (audio.paused) {
      await audio.play();
      $("#playTitle").textContent = "Sonando…";
      $("#playSub").textContent = "Fragmento de 30 s · ¿De qué año es?";
    } else audio.pause();
  } catch (e) { toast(e.code === "NO_DEVICE" ? "Abre Spotify en el móvil y vuelve a probar." : e.message); }
});
$("#btnRetry").addEventListener("click", () => current && handleCode(current.card));
$("#btnUsePreview").addEventListener("click", () => current && handleCode(current.card, "preview"));
audio.addEventListener("play", () => current?.engine === "preview" && setPlaying(true));
audio.addEventListener("pause", () => current?.engine === "preview" && setPlaying(false));
audio.addEventListener("ended", () => { setPlaying(false); $("#playSub").textContent = "Fin del fragmento"; });

// ------------------------------------------------------------------ arranque
(async function init() {
  const params = new URLSearchParams(location.search);
  if (params.has("code") || params.has("error")) {
    try { await sp.finishLogin(params); } catch (e) { toast("No se pudo conectar: " + e.message, 5000); }
  }
  refreshUI();
  renderGame();
  // Abierta desde la cámara del móvil con el enlace de una carta
  const fromHash = () => {
    if (/^#(c|s|d)=/.test(location.hash)) {
      const link = location.href;
      history.replaceState(null, "", redirectUri());
      handleCode(link);
    }
  };
  window.addEventListener("hashchange", fromHash);
  fromHash();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();

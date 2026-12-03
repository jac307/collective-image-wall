(() => {
  "use strict";
  const config = window.IMAGE_WALL_CONFIG || {};
  const pageSize = Math.min(60, Math.max(6, Number(config.pageSize) || 24));
  const refreshMs = Math.max(15000, (Number(config.refreshSeconds) || 20) * 1000);
  const gallery = document.querySelector("#gallery");
  const empty = document.querySelector("#empty-state");
  const errorState = document.querySelector("#error-state");
  const count = document.querySelector("#image-count");
  const connection = document.querySelector("#connection-status");
  const connectionText = document.querySelector("#connection-text");
  const announcement = document.querySelector("#announcement");
  const more = document.querySelector("#load-more");
  const dialog = document.querySelector("#image-dialog");
  const dialogImage = document.querySelector("#dialog-image");
  const dialogCaption = document.querySelector("#dialog-caption");
  const cards = new Map();
  const photos = new Map();
  const queue = [];
  let items = [], limit = pageSize, busy = false, active = 0, loadedOnce = false, lastCheck = 0, openImageId = "";
  let feedUrl;
  try {
    const url = new URL(config.feedUrl);
    if (url.protocol === "https:" && url.hostname === "script.google.com" && /^\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/.test(url.pathname)) feedUrl = url;
  } catch (_) { /* A blank endpoint leaves a clean, empty gallery. */ }

  function setStatus(state, text) {
    connection.dataset.state = state;
    connectionText.textContent = text;
  }

  function request(params) {
    return new Promise((resolve, reject) => {
      const callback = `ic_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const script = document.createElement("script");
      const url = new URL(feedUrl);
      Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
      url.searchParams.set("callback", callback);
      let finished = false;
      const cleanup = () => {
        clearTimeout(timer);
        script.remove();
        // A late network response can safely call this until it is discarded.
        window[callback] = () => {};
        setTimeout(() => { delete window[callback]; }, 60000);
      };
      const fail = () => { if (finished) return; finished = true; cleanup(); reject(new Error("The gallery could not connect.")); };
      const timer = setTimeout(fail, 25000);
      window[callback] = (data) => {
        if (finished) return;
        finished = true;
        cleanup();
        if (!data || data.error) reject(new Error(data?.error || "The gallery could not connect."));
        else resolve(data);
      };
      script.src = url.href;
      script.onerror = fail;
      script.referrerPolicy = "no-referrer";
      document.head.append(script);
    });
  }

  const observer = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        observer.unobserve(entry.target);
        enqueue(entry.target);
      }
    });
  }, { rootMargin: "500px" }) : null;

  function enqueue(card) {
    if (card.dataset.loading || card.dataset.loaded || !card.isConnected) return;
    card.dataset.loading = "true";
    queue.push(card);
    pump();
  }

  function pump() {
    while (active < 3 && queue.length) {
      const card = queue.shift();
      if (!card.isConnected) { delete card.dataset.loading; continue; }
      active++;
      loadPhoto(card).finally(() => { active--; pump(); });
    }
  }

  async function loadPhoto(card) {
    const id = card.dataset.id;
    const placeholder = card.querySelector(".image-placeholder");
    try {
      const data = photos.get(id) || (await request({ action: "image", id })).image;
      if (typeof data !== "string" || !/^data:image\/(jpeg|png|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(data)) throw new Error("Invalid photo.");
      if (!card.isConnected) return;
      photos.set(id, data);
      const image = new Image();
      image.alt = card._item.caption || "A photograph shared with the collection.";
      image.decoding = "async";
      image.src = data;
      await image.decode();
      if (!card.isConnected) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "image-button";
      button.setAttribute("aria-label", card._item.caption ? `View image: ${card._item.caption}` : "View shared image");
      button.append(image);
      button.addEventListener("click", () => openPhoto(card._item));
      placeholder.replaceWith(button);
      card.dataset.loaded = "true";
      card.classList.remove("image-error");
    } catch (_) {
      photos.delete(id);
      card.classList.add("image-error");
      placeholder.textContent = "This photo is taking a moment to load.";
      // The next refresh retries visible photos without removing other entries.
    } finally { delete card.dataset.loading; }
  }

  function openPhoto(item) {
    const photo = photos.get(item.id);
    if (!photo) return;
    openImageId = item.id;
    dialogImage.src = photo;
    dialogImage.alt = item.caption || "A photograph shared with the collection.";
    dialogCaption.textContent = item.caption;
    dialogCaption.hidden = !item.caption;
    dialog.showModal();
  }

  function createCard(item) {
    const card = document.createElement("figure");
    card.className = "image-card";
    card.dataset.id = item.id;
    card._item = item;
    const placeholder = document.createElement("div");
    placeholder.className = "image-placeholder";
    placeholder.textContent = "Loading image…";
    card.append(placeholder);
    const caption = document.createElement("figcaption");
    caption.textContent = item.caption;
    caption.hidden = !item.caption;
    card.append(caption);
    return card;
  }

  function render() {
    const visible = items.slice(0, limit);
    const ids = new Set(visible.map((item) => item.id));
    for (const [id, card] of cards) {
      if (!ids.has(id)) { observer?.unobserve(card); card.remove(); cards.delete(id); photos.delete(id); }
    }
    visible.forEach((item, index) => {
      let card = cards.get(item.id);
      if (!card) { card = createCard(item); cards.set(item.id, card); }
      card._item = item;
      const caption = card.querySelector("figcaption");
      caption.textContent = item.caption;
      caption.hidden = !item.caption;
      const image = card.querySelector("img");
      if (image) {
        image.alt = item.caption || "A photograph shared with the collection.";
        card.querySelector("button").setAttribute("aria-label", item.caption ? `View image: ${item.caption}` : "View shared image");
      }
      if (gallery.children[index] !== card) gallery.insertBefore(card, gallery.children[index] || null);
      if (!card.dataset.loaded && !card.dataset.loading) {
        if (observer) observer.observe(card); else enqueue(card);
      }
    });
    if (dialog.open) {
      const current = items.find((item) => item.id === openImageId);
      if (!current) dialog.close();
      else { dialogCaption.textContent = current.caption; dialogCaption.hidden = !current.caption; dialogImage.alt = current.caption || "A photograph shared with the collection."; }
    }
    count.textContent = `${items.length} ${items.length === 1 ? "image" : "images"}`;
    empty.hidden = items.length > 0;
    more.hidden = visible.length >= items.length;
    more.textContent = `Show more images (${items.length - visible.length} remaining)`;
  }

  async function refresh() {
    if (!feedUrl || busy || document.hidden) return;
    busy = true;
    if (!loadedOnce) setStatus("loading", "Connecting…");
    try {
      const data = await request({ action: "list", t: String(Date.now()) });
      if (!Array.isArray(data.items)) throw new Error("Invalid gallery response.");
      const seen = new Set();
      const updated = data.items.filter((item) => {
        if (!item || typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{10,150}$/.test(item.id) || seen.has(item.id)) return false;
        seen.add(item.id); return true;
      }).map((item) => ({ id: item.id, caption: typeof item.caption === "string" ? item.caption.slice(0, 240) : "" }));
      const previousIds = new Set(items.map((item) => item.id));
      const added = loadedOnce ? updated.filter((item) => !previousIds.has(item.id)).length : 0;
      if (added) { limit += added; announcement.textContent = `${added} new ${added === 1 ? "image has" : "images have"} joined the collection.`; }
      items = updated;
      loadedOnce = true;
      lastCheck = Date.now();
      errorState.hidden = true;
      render();
      setStatus("live", "Updates automatically");
    } catch (_) {
      setStatus("error", loadedOnce ? "Reconnecting…" : "Connection paused");
      errorState.hidden = false;
    } finally { busy = false; }
  }

  more.addEventListener("click", () => { limit += pageSize; render(); });
  document.querySelector("#retry-button").addEventListener("click", refresh);
  document.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
  dialog.addEventListener("close", () => { dialogImage.removeAttribute("src"); openImageId = ""; });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastCheck > 5000) refresh(); });
  if (feedUrl) { refresh(); setInterval(() => { if (!document.hidden) refresh(); }, refreshMs); }
})();

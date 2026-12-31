const overlay = document.querySelector("#overlay");
const roomModes = {
  ARENA: "ARENA",
  BPL: "BPL",
  BPL4: "BPL4",
  HOST_EVENT: "HOST EVENT",
};

function hide() {
  overlay.hidden = true;
  overlay.textContent = "";
}

function connect() {
  const events = new EventSource("/events");
  events.addEventListener("snapshot", ({ data }) => {
    try {
      const snapshot = JSON.parse(data);
      if (snapshot.version === 1 && snapshot.active === true && Object.hasOwn(roomModes, snapshot.roomMode)) {
        overlay.textContent = roomModes[snapshot.roomMode];
        overlay.hidden = false;
        return;
      }
    } catch {
      // The browser source stays transparent until a valid snapshot arrives.
    }
    hide();
  });
  events.onerror = () => {
    hide();
    // EventSource retries most disconnects itself. A terminal connection error needs a new source.
    if (events.readyState === EventSource.CLOSED) {
      setTimeout(connect, 2_000);
    }
  };
}

connect();

import { startApp } from "./ui.js";

// Keep SDK loading off the offline path, even if the handshake never settles.
async function connect() {
  try {
    const { AnnaAppRuntime } = await import("/static/anna-apps/_sdk/latest/index.js");
    return await AnnaAppRuntime.connect();
  } catch {
    return null;
  }
}

startApp({ connect });

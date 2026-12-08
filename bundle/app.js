import { startApp } from "./ui.js";

// The SDK lives on Anna's origin. Loading it dynamically lets the page still open as a
// plain preview (no host, read-only) when it is served outside an Anna window.
async function connect() {
  try {
    const { AnnaAppRuntime } = await import("/static/anna-apps/_sdk/latest/index.js");
    return await AnnaAppRuntime.connect();
  } catch (failure) {
    console.warn("CitePulse is not connected to Anna:", failure?.message ?? failure);
    return null;
  }
}

startApp({ anna: await connect() });

/**
 * The page that asks Chrome for the microphone. A side panel cannot show
 * Chrome's prompt, so the panel's Allow opens this in a tab: it asks, lets
 * go of the microphone at once, and closes itself when the answer is yes.
 * Chrome keeps the answer for the whole extension, the side panel included.
 */

const words = document.getElementById("words")!;
const again = document.getElementById("again") as HTMLButtonElement;

async function ask(): Promise<void> {
  again.hidden = true;
  words.textContent = "Chrome is asking. Choose Allow.";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
  } catch (err) {
    const none = err instanceof DOMException && err.name === "NotFoundError";
    words.textContent = none ? "No microphone found." : "Blocked. Allow the microphone from the icon in the address bar, then ask again.";
    again.hidden = false;
    return;
  }
  words.textContent = "Allowed. You can close this tab.";
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) await chrome.tabs.remove(tab.id);
}

again.addEventListener("click", () => void ask());
void ask();

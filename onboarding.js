const status = document.getElementById('status');
document.getElementById('allow').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(t => t.stop());
    // Toggle so the background restarts the listener even if already granted.
    await chrome.storage.local.set({ micGranted: false, enabled: true });
    await chrome.storage.local.set({ micGranted: true });
    status.textContent = '✓ Ready. Open any website and say "Hey Momo, scroll down".';
  } catch (e) {
    status.textContent = `Microphone unavailable (${e.name}). Allow it from the icon in the address bar, check your system settings, then try again.`;
  }
};

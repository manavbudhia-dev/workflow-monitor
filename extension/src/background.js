// Relays keyboard commands to the active tab and opens extension pages for content scripts.
chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'command', cmd }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'openTab' && typeof msg.url === 'string') {
    const url = /^https:\/\//.test(msg.url) ? msg.url : chrome.runtime.getURL(msg.url);
    chrome.tabs.create({ url });
  }
});

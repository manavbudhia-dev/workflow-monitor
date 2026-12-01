// Renders the chat HTML stored by the content script and opens the print dialog (Save as PDF).
(async () => {
  const { printJob } = await chrome.storage.local.get('printJob');
  if (!printJob) return;
  await chrome.storage.local.remove('printJob');
  const doc = new DOMParser().parseFromString(printJob.html, 'text/html');
  document.head.replaceWith(document.adoptNode(doc.head));
  document.body.replaceWith(document.adoptNode(doc.body));
  setTimeout(() => print(), 300);
})();

import { handleMessage } from './messages';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const response = handleMessage(message, sender, chrome.runtime.id);
  if (response) sendResponse(response);
});

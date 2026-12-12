export function syncTextareaHeight(element: HTMLTextAreaElement) {
  element.style.height = "0px";
  const borderHeight = element.offsetHeight - element.clientHeight;
  element.style.height = `${element.scrollHeight + borderHeight}px`;
}

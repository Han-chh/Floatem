export function syncTextareaHeight(element: HTMLTextAreaElement) {
  const scrollTop = element.scrollTop;
  element.style.height = "0px";
  const borderHeight = element.offsetHeight - element.clientHeight;
  element.style.height = `${element.scrollHeight + borderHeight}px`;
  element.scrollTop = scrollTop;
}

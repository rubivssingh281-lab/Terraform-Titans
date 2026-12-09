const INTERACTIVE_TARGET_SELECTOR = [
  'input',
  'textarea',
  'select',
  'button',
  'a[href]',
  '[role="button"]',
  '[role="menuitem"]',
  '[contenteditable]:not([contenteditable="false"])',
].join(',');

export function isKeyboardTargetInteractive(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object' || !('closest' in target)) return false;

  const element = target as Element;
  return Boolean(element.closest(INTERACTIVE_TARGET_SELECTOR));
}

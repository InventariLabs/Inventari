/**
 * A short, uneven buzz for a scan the screen refused, told apart by feel from
 * the one even buzz of a good scan. Phones without a vibration motor ignore it.
 */
export function buzzRefusal() {
  if ("vibrate" in navigator) navigator.vibrate([80, 60, 80]);
}

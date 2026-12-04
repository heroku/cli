/**
 * Sets `process.stdout.isTTY` for a test, so output that depends on whether stdout is a terminal
 * doesn't depend on how the tests are run. Returns a function that restores the previous value.
 */
export function setStdoutIsTTY(isTTY: boolean): () => void {
  const previous = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
  Object.defineProperty(process.stdout, 'isTTY', {configurable: true, value: isTTY, writable: true})
  return () => {
    if (previous) Object.defineProperty(process.stdout, 'isTTY', previous)
    else delete (process.stdout as {isTTY?: boolean}).isTTY
  }
}

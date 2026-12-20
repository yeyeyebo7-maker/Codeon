import { useEffect, useRef, useState } from 'react'

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

export function motionDuration(ms: number): number {
  return reducedMotion() ? 0 : ms
}

/**
 * Keeps a conditionally rendered element mounted while its close animation runs.
 * `closing` is true during the exit animation, so callers can add an `is-closing` class.
 */
export function usePresence(open: boolean, duration = 180) {
  const [rendered, setRendered] = useState(open)

  useEffect(() => {
    if (open) {
      setRendered(true)
      return
    }
    if (!rendered) return
    const timer = window.setTimeout(() => setRendered(false), motionDuration(duration))
    return () => window.clearTimeout(timer)
  }, [open, rendered, duration])

  return { mounted: open || rendered, closing: rendered && !open }
}

/**
 * Crossfades from the previous value to the next one. The previous value stays available
 * while the incoming value animates in, so the UI never blanks before the swap finishes.
 */
export function useCrossfade<T>(value: T, keyOf: (value: T) => string, duration = 180) {
  const valueKey = keyOf(value)
  const [current, setCurrent] = useState(value)
  const [previous, setPrevious] = useState<T | null>(null)

  if (valueKey !== keyOf(current)) {
    setPrevious(current)
    setCurrent(value)
  } else if (value !== current) {
    setCurrent(value)
  }

  useEffect(() => {
    if (previous === null) return
    const timer = window.setTimeout(() => setPrevious(null), motionDuration(duration))
    return () => window.clearTimeout(timer)
  }, [previous, duration])

  return { current, previous }
}

/** Keeps the last non-null value so a closing element still has content to show. */
export function useRetained<T>(value: T | null): T | null {
  const ref = useRef<T | null>(value)
  if (value !== null) ref.current = value
  return value ?? ref.current
}

/** Turns true only after `delay` ms. Prevents quick actions from flashing a pending state. */
export function useDelayedTrue(value: boolean, delay = 140): boolean {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!value) {
      setShown(false)
      return
    }
    const timer = window.setTimeout(() => setShown(true), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])

  return shown
}

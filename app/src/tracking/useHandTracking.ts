import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { HandTracker } from './handTracker'
import type { HandTrackingFrame, HandTrackingOptions, HandTrackingStatus } from './types'

export interface UseHandTrackingOptions extends HandTrackingOptions {
  videoRef: RefObject<HTMLVideoElement | null>
  enabled?: boolean
  onFrame?: (frame: HandTrackingFrame) => void
}

export interface UseHandTrackingResult {
  frame: HandTrackingFrame | null
  status: HandTrackingStatus
  error: string | null
  start: () => Promise<void>
  stop: () => void
}

function describeError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Camera permission was denied. Allow camera access and try again.'
  }
  if (error instanceof DOMException && error.name === 'NotFoundError') {
    return 'No camera was found. Connect a webcam and try again.'
  }
  return error instanceof Error ? error.message : 'Hand tracking could not start.'
}

export function useHandTracking(options: UseHandTrackingOptions): UseHandTrackingResult {
  const { videoRef, enabled = true } = options
  const [frame, setFrame] = useState<HandTrackingFrame | null>(null)
  const [status, setStatus] = useState<HandTrackingStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const trackerRef = useRef<HandTracker | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)
  const runningRef = useRef(false)
  const lastTimestampRef = useRef(0)
  const onFrameRef = useRef(options.onFrame)
  const trackerOptionsRef = useRef(options)

  useEffect(() => {
    onFrameRef.current = options.onFrame
    trackerOptionsRef.current = options
  }, [options])

  const stop = useCallback(() => {
    runningRef.current = false
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    trackerRef.current?.close()
    trackerRef.current = null
    setStatus('idle')
  }, [videoRef])

  const start = useCallback(async () => {
    if (runningRef.current) return
    setStatus('loading')
    setError(null)

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not support camera access.')
      const video = videoRef.current
      if (!video) throw new Error('The tracking video element is not ready.')

      const tracker = await HandTracker.create(trackerOptionsRef.current)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      })

      trackerRef.current = tracker
      streamRef.current = stream
      video.srcObject = stream
      video.muted = true
      video.playsInline = true
      await video.play()
      runningRef.current = true
      setStatus('running')

      const tick = (timestamp: number) => {
        if (!runningRef.current) return
        const currentVideo = videoRef.current
        const currentTracker = trackerRef.current
        if (currentVideo && currentTracker && currentVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && timestamp > lastTimestampRef.current) {
          lastTimestampRef.current = timestamp
          const nextFrame = currentTracker.detect(currentVideo, timestamp)
          setFrame(nextFrame)
          onFrameRef.current?.(nextFrame)
        }
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch (caught) {
      trackerRef.current?.close()
      trackerRef.current = null
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      setError(describeError(caught))
      setStatus('error')
    }
  }, [videoRef])

  useEffect(() => {
    if (!enabled) stop()
    return () => stop()
  }, [enabled, stop])

  return { frame, status, error, start, stop }
}

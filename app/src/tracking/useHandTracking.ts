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

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop())
}

function waitForVideoReady(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return Promise.resolve()

  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady)
      video.removeEventListener('canplay', onReady)
      video.removeEventListener('error', onError)
    }
    const onReady = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }
    const onError = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('The camera video could not be loaded.'))
    }

    video.addEventListener('loadeddata', onReady, { once: true })
    video.addEventListener('canplay', onReady, { once: true })
    video.addEventListener('error', onError, { once: true })
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) onReady()
  })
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
  const operationRef = useRef(0)
  const startPromiseRef = useRef<Promise<void> | null>(null)
  const onFrameRef = useRef(options.onFrame)
  const trackerOptionsRef = useRef(options)

  useEffect(() => {
    onFrameRef.current = options.onFrame
    trackerOptionsRef.current = options
  }, [options])

  const stop = useCallback(() => {
    operationRef.current += 1
    runningRef.current = false
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    stopStream(streamRef.current)
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    trackerRef.current?.close()
    trackerRef.current = null
    startPromiseRef.current = null
    setStatus('idle')
  }, [videoRef])

  const start = useCallback(() => {
    if (runningRef.current) return Promise.resolve()
    if (startPromiseRef.current) return startPromiseRef.current

    const operation = operationRef.current + 1
    operationRef.current = operation
    setStatus('loading')
    setError(null)

    const isCurrent = () => operationRef.current === operation
    const run = async () => {
      let stream: MediaStream | null = null
      let tracker: HandTracker | null = null

      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not support camera access.')
        const video = videoRef.current
        if (!video) throw new Error('The tracking video element is not ready.')

        // Resolve the camera request before attaching anything to the video element.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        })
        if (!isCurrent()) {
          stopStream(stream)
          return
        }

        tracker = await HandTracker.create(trackerOptionsRef.current)
        if (!isCurrent()) {
          tracker.close()
          stopStream(stream)
          return
        }

        trackerRef.current = tracker
        streamRef.current = stream
        video.muted = true
        video.autoplay = true
        video.playsInline = true
        video.srcObject = stream

        await waitForVideoReady(video)
        if (!isCurrent()) return
        await video.play()
        if (!isCurrent()) return

        runningRef.current = true
        setStatus('running')
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)

        const tick = (timestamp: number) => {
          if (!runningRef.current || !isCurrent()) return
          const currentVideo = videoRef.current
          const currentTracker = trackerRef.current
          if (
            currentVideo &&
            currentTracker &&
            currentVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            timestamp > lastTimestampRef.current
          ) {
            lastTimestampRef.current = timestamp
            const nextFrame = currentTracker.detect(currentVideo, timestamp)
            setFrame(nextFrame)
            onFrameRef.current?.(nextFrame)
          }
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      } catch (caught) {
        if (!isCurrent()) {
          tracker?.close()
          stopStream(stream)
          return
        }
        if (trackerRef.current === tracker) trackerRef.current = null
        if (streamRef.current === stream) streamRef.current = null
        tracker?.close()
        stopStream(stream)
        if (videoRef.current?.srcObject === stream) videoRef.current.srcObject = null
        setError(describeError(caught))
        setStatus('error')
      }
    }

    const promise = run()
    startPromiseRef.current = promise
    void promise.finally(() => {
      if (startPromiseRef.current === promise) startPromiseRef.current = null
    })
    return promise
  }, [videoRef])

  useEffect(() => {
    if (!enabled) stop()
    return () => stop()
  }, [enabled, stop])

  return { frame, status, error, start, stop }
}

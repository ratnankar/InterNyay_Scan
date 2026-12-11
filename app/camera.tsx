import { InAppCamera } from '@/components/InAppCamera'

// The scanner screen is the app's own camera (Auto, Manual and ID card). Auto mode finds the page with the
// page-finding model when one is set up (src/imaging/docModel.ts), otherwise with OpenCV and the JavaScript search.
// Done goes straight to the page editor; Retake and "Keep scanning" open this same screen.
export default function Camera() {
  return <InAppCamera />
}

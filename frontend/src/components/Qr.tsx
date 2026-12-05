import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

// A QR code for a wallet link (ErgoPay / ErgoAuth), drawn locally.
export function Qr({ text }: { text: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [text])
  return <div className="bg-white rounded-md p-1 w-52 h-52 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: svg }} />
}

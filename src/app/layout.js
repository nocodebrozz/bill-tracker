import './globals.css'

export const metadata = {
  title: 'Bill Tracker',
  description: 'Track and manage your bills',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
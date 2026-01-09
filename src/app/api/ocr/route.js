export const runtime = 'nodejs'

import { NextResponse } from 'next/server'

export async function POST(request) {
  try {
    const formData = await request.formData()
    const file = formData.get('file')

    if (!file || !file.type.startsWith('image/')) {
      return NextResponse.json(
        { error: 'Image file required' },
        { status: 400 }
      )
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    const text = await runVisionOCR(buffer)

    const extracted = extractBillData(text)

    // Debug: Check what we're returning
    console.log('Extracted type:', typeof extracted)
    console.log('Extracted value:', extracted)
    console.log('Extracted keys:', Object.keys(extracted))

    // Make sure we return a clean object
    const cleanData = {
      payee: String(extracted.payee || 'Unknown'),
      amount: String(extracted.amount || ''),
      dueDate: String(extracted.dueDate || '')
    }

    console.log('Clean data:', cleanData)
    return NextResponse.json(cleanData)

  } catch (err) {
    console.error(err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}

async function runVisionOCR(buffer) {
  const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY
  if (!apiKey) throw new Error('Missing GOOGLE_CLOUD_VISION_API_KEY')

  const res = await fetch(
    `https://vision.googleapis.com/v1/images:annotate?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [{
          image: { content: buffer.toString('base64') },
          features: [{ type: 'TEXT_DETECTION' }]
        }]
      })
    }
  )

  const data = await res.json()
  return data.responses?.[0]?.fullTextAnnotation?.text || ''
}

function extractBillData(text) {
  if (!text) {
    return { payee: 'Unknown', amount: '', dueDate: '' }
  }

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
  const clean = text.replace(/\s+/g, ' ').toUpperCase()

  console.log('OCR Text:', text)

  // ---- AMOUNT (take largest/final total) ----
  let amount = ''
  const foundAmounts = []

  // Pattern 1: Labeled totals
  const labeledPatterns = [
    /(?:Total|Amount Due|Balance Due|Total Due|Payment Due)[:\s]*\$?\s*([\d,]+\.?\d{0,2})/gi,
    /(?:Grand Total|Final Total)[:\s]*\$?\s*([\d,]+\.?\d{0,2})/gi
  ]

  for (const pattern of labeledPatterns) {
    let match
    while ((match = pattern.exec(clean)) !== null) {
      const amt = parseFloat(match[1].replace(/,/g, ''))
      if (amt > 0) {
        foundAmounts.push({ amount: amt, priority: 10 })
      }
    }
  }

  // Pattern 2: Any dollar amounts (lower priority)
  const dollarPattern = /\$\s*([\d,]+\.\d{2})/g
  let match
  while ((match = dollarPattern.exec(clean)) !== null) {
    const amt = parseFloat(match[1].replace(/,/g, ''))
    if (amt > 0) {
      foundAmounts.push({ amount: amt, priority: 5 })
    }
  }

  // Pick the largest amount with highest priority
  if (foundAmounts.length > 0) {
    foundAmounts.sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      return b.amount - a.amount
    })
    amount = foundAmounts[0].amount.toFixed(2)
  }
  // ---- DUE DATE ----
  const datePatterns = [
    /DUE\s*DATE[:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /DATE[:\s]*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/
  ]

  let dueDate = ''
  for (const pattern of datePatterns) {
    const match = text.match(pattern)
    if (match) {
      dueDate = normalizeDate(match[1])
      break
    }
  }

 // ---- PAYEE (universal detection) ----
 let payee = 'Unknown'
 let bestScore = 0

 // Strategy 1: Look for common bill sender patterns
 const senderPatterns = [
   /(?:From|Bill From|Remit to)[:\s]+([A-Z][A-Za-z\s&\.]{3,40})/i,
   /^([A-Z][A-Za-z\s&\.]{3,40})\n.*(?:Account|Invoice|Statement)/i,
   /Service Provider[:\s]+([A-Z][A-Za-z\s&\.]{3,40})/i
 ]

 for (const pattern of senderPatterns) {
   const match = text.match(pattern)
   if (match && match[1]) {
     payee = match[1].trim()
     bestScore = 90
     break
   }
 }

 // Strategy 2: First substantial line that looks like a company
 if (bestScore < 80) {
   const candidates = []
   
   for (let i = 0; i < Math.min(lines.length, 15); i++) {
     const line = lines[i]
     const words = line.split(/\s+/)
     let score = 0
     
     // Skip if too short or too long
     if (line.length < 3 || line.length > 50) continue
     
     // Scoring system
     score += 20 // Base score
     
     // Bonus: Near top of document
     if (i < 3) score += 30
     else if (i < 6) score += 20
     else if (i < 10) score += 10
     
     // Bonus: Has company indicators
     if (/\b(Inc|LLC|Corp|Company|Ltd|Co\.|Group|Electric|Gas|Water|Wireless|Cable|Bank|Credit)\b/i.test(line)) {
       score += 40
     }
     
     // Bonus: Has ampersand or period (e.g., "AT&T", "U.S. Bank")
     if (/[&\.]/.test(line)) score += 15
     
     // Bonus: All caps or Title Case
     if (/^[A-Z][A-Z\s&\.]+$/.test(line)) score += 20 // "PG&E", "AT&T"
     if (/^[A-Z][a-z]+(\s[A-Z][a-z]+)*$/.test(line)) score += 10 // "Verizon Wireless"
     
     // Penalty: Blacklisted words
     if (/(Invoice|Statement|Bill|Receipt|Account|Date|Total|Amount|Balance|Information|Address|Phone|Email|Description|Quantity)/i.test(line)) {
       score -= 30
     }
     
     // Penalty: Just numbers or has many numbers
     if (/^\d+$/.test(line)) score -= 100
     if ((line.match(/\d/g) || []).length > 3) score -= 20
     
     // Penalty: Has person name pattern
     if (words.length === 2 && /^[A-Z][a-z]+$/.test(words[0]) && /^[A-Z][a-z]+$/.test(words[1])) {
       score -= 25
     }
     
     candidates.push({ line, score, index: i })
   }
   
   // Sort by score and pick best
   candidates.sort((a, b) => b.score - a.score)
   
   if (candidates[0] && candidates[0].score > 30) {
     payee = candidates[0].line
     bestScore = candidates[0].score
   }
 }

 // Strategy 3: Last resort - first non-junk line
 if (payee === 'Unknown') {
   const blacklist = /(INVOICE|STATEMENT|BILL|RECEIPT|DATE|TOTAL|AMOUNT|BALANCE)/i
   payee = lines
     .slice(0, 5)
     .find(line => 
       line.length >= 3 &&
       line.length <= 50 &&
       !blacklist.test(line) &&
       !/^\d+$/.test(line)
     ) || 'Unknown'
 }

   console.log('Extracted:', { payee, amount, dueDate })

   return { 
     payee: payee || 'Unknown', 
     amount: amount || '', 
     dueDate: dueDate || '' 
   }
 }
 function normalizeDate(dateStr) {
   const [m, d, y] = dateStr.split(/[\/\-]/)
   const year = y.length === 2 ? `20${y}` : y
   return `${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
 }
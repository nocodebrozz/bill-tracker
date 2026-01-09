import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export async function GET(request) {
  const authHeader = request.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    )

    const today = new Date()
    today.setHours(0, 0, 0, 0)

    // Get all unpaid bills
    const { data: bills } = await supabase
      .from('bills')
      .select('*, profiles(email)')
      .eq('paid', false)

    if (!bills || bills.length === 0) {
      return NextResponse.json({ success: true, sent: 0, message: 'No unpaid bills' })
    }

    let sentCount = 0
    const notifications = []

    for (const bill of bills) {
      const dueDate = new Date(bill.due_date)
      dueDate.setHours(0, 0, 0, 0)
      
      const daysUntilDue = Math.floor((dueDate - today) / (1000 * 60 * 60 * 24))
      
      // Determine what notification to send based on days until due
      let notificationType = null
      let shouldSend = false

      if (daysUntilDue < 0) {
        // OVERDUE
        notificationType = 'overdue'
        shouldSend = !bill.notification_sent_overdue
      } else if (daysUntilDue === 0) {
        // DUE TODAY
        notificationType = 'due-today'
        shouldSend = !bill.notification_sent_due
      } else if (daysUntilDue <= 3) {
        // 1-3 DAYS BEFORE
        notificationType = '3-day'
        shouldSend = !bill.notification_sent_3days
      } else if (daysUntilDue <= 7) {
        // 4-7 DAYS BEFORE (1 week)
        notificationType = '1-week'
        shouldSend = !bill.notification_sent_1week
      } else if (daysUntilDue <= 14) {
        // 8-14 DAYS BEFORE (2 weeks)
        notificationType = '2-week'
        shouldSend = !bill.notification_sent_2week
      }

      if (shouldSend && notificationType) {
        const sent = await sendEmailNotification(bill, notificationType, daysUntilDue)
        
        if (sent) {
          // Mark notification as sent
          const updateField = `notification_sent_${notificationType.replace('-', '')}`
          await supabase
            .from('bills')
            .update({ [updateField]: true })
            .eq('id', bill.id)
          
          sentCount++
          notifications.push({
            bill: bill.payee,
            type: notificationType,
            daysUntilDue
          })
        }
      }
    }

    return NextResponse.json({
      success: true,
      sent: sentCount,
      notifications
    })

  } catch (error) {
    console.error('Notification error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

async function sendEmailNotification(bill, type, daysUntilDue) {
  const apiKey = process.env.SENDGRID_API_KEY
  
  // Generate dynamic message based on days
  let subject, message
  
  switch(type) {
    case 'overdue':
      const daysOverdue = Math.abs(daysUntilDue)
      subject = `OVERDUE: ${bill.payee} bill`
      message = `Your ${bill.payee} bill of $${bill.amount} is ${daysOverdue} day${daysOverdue > 1 ? 's' : ''} overdue!`
      break
    
    case 'due-today':
      subject = `Due TODAY: ${bill.payee} bill`
      message = `Your ${bill.payee} bill of $${bill.amount} is due today (${bill.due_date}).`
      break
    
    case '3-day':
      subject = `Reminder: ${bill.payee} bill due in ${daysUntilDue} day${daysUntilDue > 1 ? 's' : ''}`
      message = `Your ${bill.payee} bill of $${bill.amount} is due in ${daysUntilDue} day${daysUntilDue > 1 ? 's' : ''} (${bill.due_date}).`
      break
    
    case '1-week':
      subject = `Reminder: ${bill.payee} bill due in 1 week`
      message = `Your ${bill.payee} bill of $${bill.amount} is due in ${daysUntilDue} days (${bill.due_date}).`
      break
    
    case '2-week':
      subject = `Upcoming: ${bill.payee} bill due in 2 weeks`
      message = `Your ${bill.payee} bill of $${bill.amount} is due in ${daysUntilDue} days (${bill.due_date}).`
      break
  }

  if (!apiKey) {
    console.log(`[PLACEHOLDER] ${subject}:`, message)
    return false // Don't mark as sent without actual email
  }

  // TODO: SendGrid integration here
  console.log('Would send:', { subject, message, to: bill.profiles?.email })
  return true
}
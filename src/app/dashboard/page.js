'use client'

import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'
import { Upload, LogOut } from 'lucide-react'

export default function Dashboard() {
  const router = useRouter()
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [bills, setBills] = useState([])
  const [showUploadModal, setShowUploadModal] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [extractedData, setExtractedData] = useState(null)

  // Check if user is logged in when page loads
  useEffect(() => {
    checkUser()
  }, [])

  const checkUser = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      router.push('/')
    } else {
      setUser(user)
      loadBills(user.id)
    }
    setLoading(false)
  }

  const loadBills = async (userId) => {
    const { data } = await supabase
      .from('bills')
      .select('*')
      .eq('user_id', userId)
      .order('due_date', { ascending: true })

    if (data) setBills(data)
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files[0]
    if (!file) return

    setUploading(true)

    try {
      const formData = new FormData()   // ✅ THIS WAS MISSING
      formData.append('file', file)     // ✅ must be "file"

      const response = await fetch('/api/ocr', {
        method: 'POST',
        body: formData,
      })

      const contentType = response.headers.get('content-type')
      const text = await response.text()

      if (!contentType || !contentType.includes('application/json')) {
        throw new Error('OCR API returned non-JSON response')
      }

      const data = JSON.parse(text)
      setExtractedData(data)

    } catch (error) {
      alert('Upload failed: ' + error.message)
    } finally {
      setUploading(false)
      setShowUploadModal(false)
    }
  }


  const saveBill = async () => {
    if (!extractedData.payee || !extractedData.amount || !extractedData.dueDate) {
      alert('Please fill in all fields')
      return
    }

    try {
      const { error } = await supabase
        .from('bills')
        .insert([{
          user_id: user.id,
          payee: extractedData.payee,
          amount: parseFloat(extractedData.amount),
          due_date: extractedData.dueDate,
          paid: false
        }])

      if (error) throw error

      loadBills(user.id)
      setExtractedData(null)
    } catch (error) {
      alert('Error saving bill: ' + error.message)
    }
  }

  const togglePaid = async (billId, currentStatus) => {
    try {
      const { error } = await supabase
        .from('bills')
        .update({ 
          paid: !currentStatus,
          paid_at: !currentStatus ? new Date().toISOString() : null
        })
        .eq('id', billId)

      if (error) throw error

      // Refresh the list
      loadBills(user.id)
    } catch (error) {
      alert('Error updating bill: ' + error.message)
    }
  }

  const deleteBill = async (billId) => {
    if (!confirm('Are you sure you want to delete this bill?')) return

    try {
      const { error } = await supabase
        .from('bills')
        .delete()
        .eq('id', billId)

      if (error) throw error

      loadBills(user.id)
    } catch (error) {
      alert('Error deleting bill: ' + error.message)
    }
  }
  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.push('/')
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl">Loading...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm">
        <div className="max-w-4xl mx-auto px-4 py-4 flex justify-between items-center">
          <h1 className="text-2xl font-bold text-gray-800">Bill Tracker</h1>
          <div className="flex items-center gap-4">
            <span className="text-sm text-gray-600">{user?.email}</span>
            <button
              onClick={handleLogout}
              className="text-gray-600 hover:text-gray-800"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="mb-6">
          <div className="flex justify-between items-center mb-4">
            <div>
              <h2 className="text-xl font-semibold text-gray-800">Your Bills</h2>
              <p className="text-sm text-gray-600 mt-1">
                {bills.filter(b => !b.paid).length} unpaid bills • 
                ${bills.filter(b => !b.paid).reduce((sum, b) => sum + parseFloat(b.amount || 0), 0).toFixed(2)} total due
              </p>
            </div>
            
            <button
              onClick={() => setShowUploadModal(true)}
              className="bg-blue-600 text-white px-4 py-2 rounded-md hover:bg-blue-700 transition flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              Upload Bill
            </button>
          </div>
        </div>

        {bills.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            No bills yet. Upload your first bill to get started!
          </div>
        ) : (
          <div className="space-y-3">
            {bills
              .sort((a, b) => {
                if (a.paid !== b.paid) return a.paid ? 1 : -1
                return new Date(a.due_date) - new Date(b.due_date)
              })
              .map((bill) => (
                <div 
                  key={bill.id} 
                  className={`bg-white rounded-lg shadow p-4 flex items-center justify-between ${
                    bill.paid ? 'opacity-60 bg-gray-50' : ''
                  }`}
                >
                  <div className="flex-1">
                    <div className={`font-medium ${bill.paid ? 'line-through text-gray-500' : ''}`}>
                      {bill.payee}
                    </div>
                    <div className="text-sm text-gray-600">
                      ${bill.amount} - Due: {new Date(bill.due_date).toLocaleDateString()}
                      {bill.paid && <span className="ml-2 text-green-600 font-medium">✓ Paid</span>}
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => togglePaid(bill.id, bill.paid)}
                      className={`px-4 py-2 rounded-md transition ${
                        bill.paid 
                          ? 'bg-gray-200 text-gray-700 hover:bg-gray-300' 
                          : 'bg-green-600 text-white hover:bg-green-700'
                      }`}
                    >
                      {bill.paid ? 'Unpaid' : 'Mark Paid'}
                    </button>
                    
                    <button
                      onClick={() => deleteBill(bill.id)}
                      className="px-3 py-2 text-red-600 hover:bg-red-50 rounded-md transition"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </main>

      {/* Upload Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-semibold">Upload Bill Image</h3>
              <button onClick={() => setShowUploadModal(false)}>
                <span className="text-2xl">&times;</span>
              </button>
            </div>
            <input
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              className="w-full"
              disabled={uploading}
            />
            {uploading && (
              <p className="text-sm text-gray-600 mt-2">Processing image...</p>
            )}
          </div>
        </div>
      )}

      {/* Edit Extracted Data Modal */}
     {extractedData && (
  <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
    <div className="bg-white rounded-lg p-6 w-full max-w-md">
      <h3 className="text-lg font-semibold mb-4">Confirm Bill Details</h3>

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Payee
          </label>
          <input
            type="text"
            value={extractedData.payee === 'Unknown' ? '' : extractedData.payee}
            placeholder="Enter company or utility name"
            onChange={(e) =>
              setExtractedData({ ...extractedData, payee: e.target.value })
            }
            className={`w-full px-3 py-2 border rounded-md ${
              !extractedData.payee || extractedData.payee === 'Unknown'
                ? 'border-yellow-400'
                : 'border-gray-300'
            }`}
          />
          {(!extractedData.payee || extractedData.payee === 'Unknown') && (
            <p className="text-xs text-yellow-600 mt-1">
              We couldn't confidently detect this field — please review.
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Amount
          </label>
          <input
            type="number"
            step="0.01"
            value={extractedData.amount}
            onChange={(e) =>
              setExtractedData({ ...extractedData, amount: e.target.value })
            }
            className={`w-full px-3 py-2 border rounded-md ${
              !extractedData.amount || extractedData.amount === '0.00'
                ? 'border-yellow-400'
                : 'border-gray-300'
            }`}
          />
          {(!extractedData.amount || extractedData.amount === '0.00') && (
            <p className="text-xs text-yellow-600 mt-1">
              We couldn't confidently detect this field — please review.
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Due Date
          </label>
          <input
            type="date"
            value={extractedData.dueDate}
            onChange={(e) =>
              setExtractedData({ ...extractedData, dueDate: e.target.value })
            }
            className="w-full px-3 py-2 border border-gray-300 rounded-md"
          />
        </div>
      </div>

      <div className="flex gap-2 mt-6">
        <button
                  onClick={saveBill}
                  className="flex-1 bg-blue-600 text-white py-2 px-4 rounded-md hover:bg-blue-700"
                >
                  Save Bill
                </button>
                <button
                  onClick={() => setExtractedData(null)}
                  className="flex-1 bg-gray-200 text-gray-800 py-2 px-4 rounded-md hover:bg-gray-300"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

            </div>
          )
        }
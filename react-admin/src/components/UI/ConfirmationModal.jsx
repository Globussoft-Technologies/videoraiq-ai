import { useId } from 'react'
import { createPortal } from 'react-dom'

export default function ConfirmationModal({ open, title, message, confirmLabel, onClose, onConfirm, danger = false }) {
  const titleId = useId()
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="w-full max-w-[380px] rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#16171d]">
        <h3 id={titleId} className="mb-4 text-center text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
        <div className="mb-6 text-center text-sm leading-relaxed text-gray-600 dark:text-gray-400">{message}</div>
        <div className="flex gap-3">
          <button type="button" onClick={onClose}
            className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 dark:border-white/10 dark:bg-white/5 dark:text-gray-200 dark:hover:bg-white/10">Cancel</button>
          <button type="button" onClick={onConfirm}
            className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-medium text-white ${danger ? 'bg-red-600 hover:bg-red-500' : 'bg-purple-600 hover:bg-purple-500'}`}>{confirmLabel}</button>
        </div>
      </div>
    </div>, document.body,
  )
}

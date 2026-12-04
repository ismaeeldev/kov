import * as React from 'react'
import { ArrowLeft, Check, Download } from 'lucide-react'
import { motion } from 'framer-motion'
import { useNavigate, useParams } from 'react-router-dom'
import { Badge, type badgeVariants } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { InlineError } from '@/components/ui/InlineError'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAuth } from '@/hooks/useAuth'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { supabase } from '@/lib/supabase'
import { apiRead, apiWrite, ApiTimeoutError } from '@/lib/apiClient'
import type { VariantProps } from 'class-variance-authority'

type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled'
type PaymentMode = 'virement' | 'cheque' | 'especes' | 'autre'

interface InvoiceDetail {
  id: string
  reference: string | null
  invoice_type: 'acompte' | 'situation' | 'solde' | 'totalite'
  amount_ttc: number
  status: InvoiceStatus
  issued_at: string | null
  due_date: string
  paid_at: string | null
  late_penalty_mention: boolean
  recovery_indemnity_eur: number
  document_id: string | null
  client_id: string
  quote_id: string
  client: { name: string; email: string | null } | null
  quote: { reference: string } | null
}

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'Brouillon',
  sent: 'Envoyée',
  paid: 'Payée',
  overdue: 'En retard',
  cancelled: 'Annulée',
}

const STATUS_TONE: Record<InvoiceStatus, VariantProps<typeof badgeVariants>['tone']> = {
  draft: 'neutral',
  sent: 'info',
  paid: 'success',
  overdue: 'error',
  cancelled: 'neutral',
}

const INVOICE_TYPE_LABELS: Record<InvoiceDetail['invoice_type'], string> = {
  acompte: 'Acompte',
  situation: 'Situation',
  solde: 'Solde',
  totalite: 'Totalité',
}

const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  virement: 'Virement',
  cheque: 'Chèque',
  especes: 'Espèces',
  autre: 'Autre',
}

/**
 * Invoice detail screen — the missing piece the client's counter-test
 * (2026-12-04) found: "pas d'écran de détail... un clic sur la facture ouvre
 * la fiche client." Mirrors IssuedQuoteView.tsx's shape (reference, PDF
 * download via a signed Storage URL, a real status-changing action) but for
 * invoices: the "Marquer payée" modal is the real missing capability —
 * paid_at/status existed in the schema since migration 0006 but nothing in
 * the UI ever set them.
 */
export default function InvoiceDetailPage() {
  const { invoiceId } = useParams<{ invoiceId: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()
  const isOnline = useOnlineStatus()
  const [invoice, setInvoice] = React.useState<InvoiceDetail | null>(null)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [downloadError, setDownloadError] = React.useState<string | null>(null)
  const [downloadStatus, setDownloadStatus] = React.useState<'idle' | 'preparing' | 'ready'>('idle')
  const [markPaidOpen, setMarkPaidOpen] = React.useState(false)
  const fetchedFor = React.useRef<string | null>(null)

  const load = React.useCallback(async () => {
    if (!invoiceId) return
    setLoadError(null)
    try {
      const { data, error } = await apiRead((client) =>
        client
          .from('invoices')
          .select(
            'id, reference, invoice_type, amount_ttc, status, issued_at, due_date, paid_at, late_penalty_mention, recovery_indemnity_eur, document_id, client_id, quote_id, client:clients(name, email), quote:quotes(reference)',
          )
          .eq('id', invoiceId)
          .single(),
      )
      if (error) {
        setLoadError(error.message)
        return
      }
      setInvoice(data as unknown as InvoiceDetail)
    } catch (err) {
      setLoadError(err instanceof ApiTimeoutError ? err.message : String(err))
    }
  }, [invoiceId])

  React.useEffect(() => {
    if (!user || !invoiceId || fetchedFor.current === invoiceId) return
    fetchedFor.current = invoiceId
    load()
  }, [user, invoiceId, load])

  async function handleDownload() {
    if (!invoice?.document_id) return
    setDownloadError(null)
    setDownloadStatus('preparing')
    try {
      const { data: doc, error: docError } = await apiRead((client) =>
        client.from('documents').select('storage_path').eq('id', invoice.document_id).single(),
      )
      if (docError || !doc) {
        setDownloadStatus('idle')
        setDownloadError('Document introuvable.')
        return
      }
      const { data: signed, error: signError } = await supabase.storage
        .from('documents')
        .createSignedUrl(doc.storage_path, 60)
      if (signError || !signed) {
        setDownloadStatus('idle')
        setDownloadError('Impossible de générer le lien de téléchargement.')
        return
      }
      window.open(signed.signedUrl, '_blank', 'noopener,noreferrer')
      setDownloadStatus('ready')
      setTimeout(() => setDownloadStatus('idle'), 1600)
    } catch (err) {
      setDownloadStatus('idle')
      setDownloadError(err instanceof ApiTimeoutError ? err.message : String(err))
    }
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <InlineError message={loadError} onRetry={load} />
      </div>
    )
  }

  if (!invoice) {
    return (
      <div className="mx-auto flex min-h-screen max-w-2xl lg:max-w-[1200px] flex-col p-6">
        <Skeleton className="mb-4 h-4 w-16 rounded-xs" />
        <Skeleton className="h-7 w-48 rounded-xs" />
        <Skeleton className="mt-6 h-40 w-full rounded-md" />
      </div>
    )
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl lg:max-w-[1200px] flex-col p-6">
      <button
        type="button"
        onClick={() => navigate('/invoices')}
        className="mb-4 flex w-fit items-center gap-1.5 text-[13px] font-bold text-text-mid outline-none transition-colors hover:text-text-hi focus-visible:ring-2 focus-visible:ring-brand-500/45 focus-visible:ring-offset-2 focus-visible:ring-offset-page-bg"
      >
        <ArrowLeft size={16} strokeWidth={2.5} />
        Factures
      </button>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24 }}
        className="mb-4 flex items-center justify-between"
      >
        <div>
          <h1 className="font-serif text-[22px] font-black text-text-hi">
            {invoice.reference ?? 'Facture'}
          </h1>
          <p className="mt-0.5 text-[13px] text-text-mid">
            {INVOICE_TYPE_LABELS[invoice.invoice_type]} — devis {invoice.quote?.reference ?? '—'}
          </p>
        </div>
        <Badge tone={STATUS_TONE[invoice.status]}>{STATUS_LABELS[invoice.status]}</Badge>
      </motion.div>

      <div className="rounded-card border border-divider/60 bg-surface p-5 shadow-raised">
        <div className="mb-4 flex items-center justify-between border-b border-divider/40 pb-3 text-[13px]">
          <span className="font-bold text-text-mid">
            {invoice.issued_at
              ? `Émis le ${new Date(invoice.issued_at).toLocaleDateString('fr-FR')}`
              : 'Non émis'}
          </span>
          <span className="text-[14px] font-bold text-text-hi">{invoice.client?.name ?? 'Client'}</span>
        </div>

        <div className="flex items-center justify-between text-[13px]">
          <span className="text-text-mid">Échéance</span>
          <span className="font-mono tabular-nums font-bold text-text-hi">
            {new Date(invoice.due_date).toLocaleDateString('fr-FR')}
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-divider/40 pt-3 text-[15px]">
          <span className="font-extrabold text-text-hi">Montant TTC</span>
          <span className="font-mono tabular-nums font-black text-text-hi">
            {invoice.amount_ttc.toFixed(2)} €
          </span>
        </div>

        {invoice.status === 'paid' && invoice.paid_at ? (
          <div className="mt-3 flex items-center gap-2 rounded-sm bg-success-bg p-3 text-[13px] font-bold text-success-text">
            <Check size={16} strokeWidth={2.5} />
            Payée le {new Date(invoice.paid_at).toLocaleDateString('fr-FR')}
          </div>
        ) : null}

        {invoice.late_penalty_mention ? (
          <p className="mt-3 text-[11px] text-text-low">
            Pénalités de retard et indemnité forfaitaire de recouvrement de{' '}
            {invoice.recovery_indemnity_eur.toFixed(2)} € mentionnées.
          </p>
        ) : null}
      </div>

      {downloadError ? <InlineError message={downloadError} className="mt-4" /> : null}

      <Button
        variant="primary"
        className="mt-4"
        onClick={handleDownload}
        disabled={downloadStatus === 'preparing' || !invoice.document_id}
      >
        {downloadStatus === 'ready' ? (
          <>
            <Check size={16} strokeWidth={2.5} />
            PDF ouvert
          </>
        ) : (
          <>
            <Download size={16} strokeWidth={2.5} />
            {downloadStatus === 'preparing'
              ? 'Préparation...'
              : invoice.document_id
                ? 'Télécharger le PDF'
                : 'PDF non disponible'}
          </>
        )}
      </Button>

      {invoice.status !== 'paid' && invoice.status !== 'cancelled' ? (
        <Button variant="ghost" className="mt-2" disabled={!isOnline} onClick={() => setMarkPaidOpen(true)}>
          <Check size={16} strokeWidth={2} />
          Marquer payée
        </Button>
      ) : null}

      {markPaidOpen ? (
        <MarkPaidModal
          invoiceId={invoice.id}
          clientId={invoice.client_id}
          defaultAmount={invoice.amount_ttc}
          onClose={() => setMarkPaidOpen(false)}
          onSaved={() => {
            setMarkPaidOpen(false)
            load()
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * The "Marquer payée" action the client explicitly asked for: "Je n'ai
 * trouvé aucun moyen de la marquer payée à la main." Writes the real
 * paid_at/status columns (ready since migration 0006, never set by any UI
 * until now) — amount/date/mode as the client's own "renvoyé au
 * développeur" item 2 specifies.
 */
function MarkPaidModal({
  invoiceId,
  clientId,
  defaultAmount,
  onClose,
  onSaved,
}: {
  invoiceId: string
  clientId: string
  defaultAmount: number
  onClose: () => void
  onSaved: () => void
}) {
  const { user } = useAuth()
  const isOnline = useOnlineStatus()
  const [paidDate, setPaidDate] = React.useState(() => new Date().toISOString().slice(0, 10))
  const [paidAmount, setPaidAmount] = React.useState(String(defaultAmount.toFixed(2)))
  const [paymentMode, setPaymentMode] = React.useState<PaymentMode>('virement')
  const [status, setStatus] = React.useState<'idle' | 'saving' | 'error'>('idle')
  const [error, setError] = React.useState<string | null>(null)
  const savingRef = React.useRef(false)

  async function handleSave() {
    if (!user || savingRef.current) return
    savingRef.current = true
    setStatus('saving')
    setError(null)
    try {
      const { error: updateError } = await apiWrite((client) =>
        client
          .from('invoices')
          .update({ status: 'paid', paid_at: paidDate })
          .eq('id', invoiceId),
      )
      if (updateError) {
        savingRef.current = false
        setStatus('error')
        setError(updateError.message)
        return
      }
      // The exact amount/mode aren't columns on `invoices` (only paid_at/
      // status are) — recorded as a journal entry so the information isn't
      // silently dropped, matching how every other money-moving action in
      // this app (invoice creation itself, agent-executed steps) auto-feeds
      // the journal rather than inventing a separate payments table for a
      // first version of this feature. Non-fatal: the invoice is genuinely
      // marked paid at this point regardless of whether this secondary write
      // succeeds.
      const { error: journalError } = await apiWrite((client) =>
        client.from('journal').insert({
          owner_id: user.id,
          client_id: clientId,
          entry_type: 'facture',
          direction: 'inbound',
          title: `Paiement reçu — ${Number(paidAmount).toFixed(2)} € (${PAYMENT_MODE_LABELS[paymentMode]})`,
          related_invoice_id: invoiceId,
        }),
      )
      if (journalError) {
        console.error('Failed to auto-feed journal on payment:', journalError.message)
      }
      savingRef.current = false
      setStatus('idle')
      onSaved()
    } catch (err) {
      savingRef.current = false
      setStatus('error')
      setError(err instanceof ApiTimeoutError ? err.message : String(err))
    }
  }

  return (
    <Modal onClose={onClose} labelledBy="mark-paid-modal-title" panelClassName="max-w-sm">
      <h2 id="mark-paid-modal-title" className="font-serif text-[18px] font-black text-text-hi">
        Marquer payée
      </h2>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="paid-date" className="text-[11px] font-bold tracking-[0.05em] text-text-mid uppercase">
          Date de paiement
        </label>
        <input
          id="paid-date"
          type="date"
          value={paidDate}
          onChange={(e) => setPaidDate(e.target.value)}
          className="rounded-sm border-[1.5px] border-divider bg-surface px-3 py-2.5 text-[13px] font-bold text-text-hi outline-none focus-visible:ring-2 focus-visible:ring-brand-500/45"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="paid-amount" className="text-[11px] font-bold tracking-[0.05em] text-text-mid uppercase">
          Montant reçu (€)
        </label>
        <input
          id="paid-amount"
          type="number"
          step="0.01"
          value={paidAmount}
          onChange={(e) => setPaidAmount(e.target.value)}
          className="rounded-sm border-[1.5px] border-divider bg-surface px-3 py-2.5 text-[13px] font-bold text-text-hi outline-none focus-visible:ring-2 focus-visible:ring-brand-500/45"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-bold tracking-[0.05em] text-text-mid uppercase">
          Mode de paiement
        </span>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(PAYMENT_MODE_LABELS) as PaymentMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setPaymentMode(mode)}
              className={`rounded-sm border-[1.5px] px-3 py-2.5 text-[12px] font-bold transition-all outline-none focus-visible:ring-2 focus-visible:ring-brand-500/45 ${
                paymentMode === mode
                  ? 'border-brand-500 bg-brand-700 text-white'
                  : 'border-divider bg-surface text-text-hi hover:border-border-hover'
              }`}
            >
              {PAYMENT_MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>

      {status === 'error' && error ? <InlineError message={error} /> : null}

      <div className="flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onClose}>
          Annuler
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={status === 'saving' || !isOnline || !paidDate || !paidAmount}
          onClick={handleSave}
        >
          {status === 'saving' ? 'Enregistrement...' : 'Confirmer le paiement'}
        </Button>
      </div>
    </Modal>
  )
}

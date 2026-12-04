// Kōv — Edge Function: invoice-issue
// Source: client counter-test (2026-12-04) — "La facture n'est pas une vraie
// facture. Pas de numéro visible, pas d'écran de détail, pas de PDF : un clic
// sur la facture ouvre la fiche client. Elle est marquée « Envoyée » dès sa
// création alors que rien n'a été envoyé."
//
// Called right after InvoiceCreateModal's insert (same two-step shape as
// quote-issue, but simpler: an invoice is never edited/reissued like a quote,
// so there is no quote_versions-style immutable snapshot/version history
// here — one invoice row, one PDF, generated once, read live from the
// invoice + its source quote/client/business at generation time). Assigns a
// real, unique reference (mirrors generateReference in
// src/features/quotes/useQuoteEditor.ts, same FAC-YYYY-NNNN shape as
// quotes' DEV-YYYY-NNNN), generates a PDF, stores it in the existing
// owner-scoped 'documents' Storage bucket + a documents row (doc_type
// 'invoice_pdf', already in migration 0008's check constraint — unused until
// now), and links it via invoices.document_id.
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib@1'
import { withCors } from '../_shared/cors.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const INVOICE_TYPE_LABELS: Record<string, string> = {
  acompte: 'Facture d’acompte',
  situation: 'Facture de situation',
  solde: 'Facture de solde',
  totalite: 'Facture',
}

function generatePdfBytes(data: {
  reference: string
  invoiceType: string
  issuedAt: string
  dueDate: string
  amountTtc: number
  business: Record<string, unknown>
  client: Record<string, unknown>
  quoteReference: string
  latePenaltyMention: boolean
  recoveryIndemnityEur: number
}): Promise<Uint8Array> {
  return (async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([595.28, 841.89])
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold)

    let y = 800
    const left = 50

    page.drawText(String(data.business.legal_name ?? ''), { x: left, y, size: 16, font: boldFont })
    y -= 20
    page.drawText(`SIREN: ${data.business.siren ?? ''}`, { x: left, y, size: 9, font })
    y -= 30

    page.drawText(`${INVOICE_TYPE_LABELS[data.invoiceType] ?? 'Facture'} ${data.reference}`, {
      x: left,
      y,
      size: 14,
      font: boldFont,
    })
    y -= 18
    page.drawText(`Émis le ${new Date(data.issuedAt).toLocaleDateString('fr-FR')}`, {
      x: left,
      y,
      size: 9,
      font,
    })
    y -= 14
    page.drawText(`Échéance le ${new Date(data.dueDate).toLocaleDateString('fr-FR')}`, {
      x: left,
      y,
      size: 9,
      font,
    })
    y -= 14
    page.drawText(`Devis de référence : ${data.quoteReference}`, { x: left, y, size: 9, font })
    y -= 24

    page.drawText(`Client : ${data.client.name ?? ''}`, { x: left, y, size: 11, font })
    y -= 30

    page.drawText('Montant TTC à régler', { x: left, y, size: 10, font: boldFont })
    y -= 20
    page.drawText(`${data.amountTtc.toFixed(2)} €`, { x: left, y, size: 20, font: boldFont })
    y -= 34

    if (data.latePenaltyMention) {
      page.drawText(
        `Pénalités de retard et indemnité forfaitaire de recouvrement de ${data.recoveryIndemnityEur.toFixed(2)} € applicables en cas de paiement après l'échéance.`,
        { x: left, y, size: 7, font, color: rgb(0.4, 0.4, 0.4) },
      )
    }

    return doc.save()
  })()
}

Deno.serve(withCors(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return new Response(JSON.stringify({ error: 'Missing Authorization header' }), { status: 401 })
  }

  let invoiceId: string | undefined
  try {
    const body = await req.json()
    invoiceId = body.invoiceId
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400 })
  }
  if (!invoiceId) {
    return new Response(JSON.stringify({ error: 'Missing invoiceId' }), { status: 400 })
  }

  const callerClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  })
  const {
    data: { user },
    error: userError,
  } = await callerClient.auth.getUser()
  if (userError || !user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired session' }), { status: 401 })
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

  const { data: invoice, error: invoiceError } = await admin
    .from('invoices')
    .select('*')
    .eq('id', invoiceId)
    .eq('owner_id', user.id)
    .single()
  if (invoiceError || !invoice) {
    return new Response(JSON.stringify({ error: 'Facture introuvable ou non autorisée.' }), {
      status: 404,
    })
  }
  if (!invoice.reference) {
    // The caller (InvoiceCreateModal.tsx) sets reference at insert time —
    // migration 0019 made invoices.reference NOT NULL, so this should be
    // unreachable, but fail clearly rather than generating a second
    // reference scheme here if it somehow is.
    return new Response(JSON.stringify({ error: 'Facture sans référence — insertion incomplète.' }), {
      status: 409,
    })
  }
  if (invoice.document_id) {
    // Already issued (e.g. a retry after the caller didn't see the first
    // response) — idempotent, return the existing document rather than
    // generating a second PDF for the same row.
    return new Response(
      JSON.stringify({
        success: true,
        invoiceId,
        reference: invoice.reference,
        documentId: invoice.document_id,
        alreadyIssued: true,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const [
    { data: quote, error: quoteError },
    { data: client, error: clientError },
    { data: business, error: businessError },
  ] = await Promise.all([
    admin.from('quotes').select('reference').eq('id', invoice.quote_id).single(),
    admin.from('clients').select('id, name').eq('id', invoice.client_id).single(),
    admin
      .from('businesses')
      .select('legal_name, siren')
      .eq('owner_id', user.id)
      .single(),
  ])
  if (quoteError || !quote) {
    return new Response(JSON.stringify({ error: 'Devis de référence introuvable.' }), { status: 404 })
  }
  if (clientError || !client) {
    return new Response(JSON.stringify({ error: 'Client introuvable.' }), { status: 404 })
  }
  if (businessError || !business) {
    return new Response(JSON.stringify({ error: 'Entreprise introuvable.' }), { status: 404 })
  }

  const reference = invoice.reference as string

  let pdfBytes: Uint8Array
  try {
    pdfBytes = await generatePdfBytes({
      reference,
      invoiceType: invoice.invoice_type,
      issuedAt: invoice.issued_at ?? new Date().toISOString(),
      dueDate: invoice.due_date,
      amountTtc: Number(invoice.amount_ttc),
      business,
      client,
      quoteReference: quote.reference,
      latePenaltyMention: invoice.late_penalty_mention,
      recoveryIndemnityEur: Number(invoice.recovery_indemnity_eur),
    })
  } catch (err) {
    return new Response(
      JSON.stringify({ error: 'Échec de la génération du PDF: ' + String(err) }),
      { status: 500 },
    )
  }

  const storagePath = `${user.id}/invoice_pdf/${invoiceId}.pdf`
  const { error: uploadError } = await admin.storage
    .from('documents')
    .upload(storagePath, pdfBytes, { contentType: 'application/pdf', upsert: false })
  if (uploadError) {
    return new Response(
      JSON.stringify({ error: 'Échec du stockage du PDF: ' + uploadError.message }),
      { status: 500 },
    )
  }

  const { data: documentRow, error: documentError } = await admin
    .from('documents')
    .insert({
      owner_id: user.id,
      client_id: client.id,
      name: `${INVOICE_TYPE_LABELS[invoice.invoice_type] ?? 'Facture'} ${reference}.pdf`,
      doc_type: 'invoice_pdf',
      storage_path: storagePath,
      mime_type: 'application/pdf',
      size_bytes: pdfBytes.byteLength,
    })
    .select('id')
    .single()
  if (documentError || !documentRow) {
    return new Response(
      JSON.stringify({ error: 'Échec de l’enregistrement du document: ' + documentError?.message }),
      { status: 500 },
    )
  }

  // reference was already set by the caller at insert time (migration 0019
  // made it NOT NULL) — only document_id is new here. Status stays 'draft'
  // — the schema's own default — never 'sent', since nothing has actually
  // been sent anywhere (no email/SMS provider exists in this codebase yet;
  // see executePlan.ts's file-level comment on the same point). Marking it
  // sent/paid is a deliberate, honest manual action the artisan takes
  // later, not an automatic side effect of generating the PDF.
  const { error: updateError } = await admin
    .from('invoices')
    .update({ document_id: documentRow.id })
    .eq('id', invoiceId)
  if (updateError) {
    return new Response(
      JSON.stringify({ error: 'Échec de la mise à jour de la facture: ' + updateError.message }),
      { status: 500 },
    )
  }

  return new Response(
    JSON.stringify({ success: true, invoiceId, reference, documentId: documentRow.id }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}))

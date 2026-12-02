import * as React from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, Lock, XCircle } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { useAuth } from '@/hooks/useAuth'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

/**
 * Set new password — reached from the password-reset email link
 * (ForgotPasswordPage's redirectTo). Deliberately NOT wrapped in
 * GuestOnlyRoute (the recovery link signs the user in, so `user` is truthy
 * here — GuestOnlyRoute would bounce straight to /home, making this page
 * unreachable) nor ProtectedRoute (would bounce an onboarding-incomplete
 * user to /onboarding instead of letting them finish resetting their
 * password first). Client-reported bug, 2026-11-27: this page never
 * existed — the reset email's link just logged the user in and landed on
 * /sign-in with no way to actually type a new password.
 */
export default function ResetPasswordPage() {
  const { user, isLoading: authLoading } = useAuth()
  const isOnline = useOnlineStatus()

  const [password, setPassword] = React.useState('')
  const [confirmPassword, setConfirmPassword] = React.useState('')
  const [showPassword, setShowPassword] = React.useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false)
  const [status, setStatus] = React.useState<'idle' | 'submitting' | 'error' | 'done'>('idle')
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const submittingRef = React.useRef(false)

  const isLengthValid = password.length >= 8
  const isMatchValid = password.length > 0 && password === confirmPassword

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isOnline || submittingRef.current) return

    if (password !== confirmPassword) {
      setStatus('error')
      setErrorMessage('Les mots de passe ne correspondent pas.')
      return
    }
    if (password.length < 8) {
      setStatus('error')
      setErrorMessage('Le mot de passe doit contenir au moins 8 caractères.')
      return
    }

    submittingRef.current = true
    setStatus('submitting')
    setErrorMessage(null)

    const { error } = await supabase.auth.updateUser({ password })

    submittingRef.current = false
    if (error) {
      setStatus('error')
      setErrorMessage(
        error.message === 'Failed to fetch' || error.message.includes('fetch')
          ? 'Impossible de joindre le serveur. Vérifie ta connexion internet.'
          : error.message,
      )
      return
    }

    setStatus('done')
  }

  const isSubmitting = status === 'submitting'

  if (authLoading) {
    return (
      <AuthLayout
        title="Nouveau mot de passe"
        subtitle="Vérification du lien en cours..."
        tagline="Récupération de compte"
        showTrustBadges={false}
      >
        <div className="flex items-center justify-center py-8">
          <Loader2 size={28} className="animate-spin text-brand-300" />
        </div>
      </AuthLayout>
    )
  }

  // No session means the recovery link is missing, expired, or already
  // used — Supabase recovery tokens are single-use. Send them back to
  // request a fresh one rather than showing a form that will only fail.
  if (!user) {
    return (
      <AuthLayout
        title="Lien invalide ou expiré"
        subtitle="Ce lien de réinitialisation n'est plus valable — demande-en un nouveau."
        tagline="Récupération de compte"
        showTrustBadges={false}
      >
        <Button asChild variant="primary" className="w-full shadow-accent-glow">
          <Link to="/forgot-password" className="inline-flex items-center justify-center gap-2">
            <ArrowLeft size={16} />
            Redemander un lien
          </Link>
        </Button>
      </AuthLayout>
    )
  }

  if (status === 'done') {
    return (
      <AuthLayout
        title="Mot de passe mis à jour"
        subtitle="Ton nouveau mot de passe est actif — tu peux t'en servir dès maintenant."
        tagline="Récupération de compte"
        showTrustBadges={false}
      >
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-brand-500/15 text-brand-300 shadow-accent-glow">
            <CheckCircle2 size={38} strokeWidth={2.25} />
          </div>
          <Button asChild variant="primary" className="w-full shadow-accent-glow">
            <Link to="/sign-in">Se connecter</Link>
          </Button>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Nouveau mot de passe"
      subtitle="Choisis un nouveau mot de passe pour ton compte artisan."
      tagline="Récupération de compte"
      showTrustBadges={false}
    >
      <AnimatePresence mode="wait">
        {status === 'error' && errorMessage && (
          <motion.div
            initial={{ opacity: 0, height: 0, y: -8 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            role="alert"
            className="mb-5 flex items-start gap-3 rounded-sm border border-error/30 bg-error-bg/15 p-3.5 text-[13px] font-medium text-error-text"
          >
            <AlertCircle size={18} className="mt-0.5 shrink-0 text-error" />
            <div className="flex-1 leading-snug">{errorMessage}</div>
          </motion.div>
        )}
      </AnimatePresence>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          type={showPassword ? 'text' : 'password'}
          label="Nouveau mot de passe"
          autoComplete="new-password"
          placeholder="••••••••••••"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={isSubmitting}
          leftIcon={<Lock size={17} />}
          rightAdornment={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Masquer' : 'Afficher'}
              className="flex h-8 w-8 items-center justify-center rounded-xs text-text-low transition-colors hover:text-text-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/45"
              tabIndex={-1}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          }
        />

        <Input
          type={showConfirmPassword ? 'text' : 'password'}
          label="Confirmer le mot de passe"
          autoComplete="new-password"
          placeholder="••••••••••••"
          required
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          disabled={isSubmitting}
          leftIcon={<Lock size={17} />}
          rightAdornment={
            <button
              type="button"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              aria-label={showConfirmPassword ? 'Masquer' : 'Afficher'}
              className="flex h-8 w-8 items-center justify-center rounded-xs text-text-low transition-colors hover:text-text-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/45"
              tabIndex={-1}
            >
              {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          }
        />

        {password.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px]">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 font-bold transition-colors',
                isLengthValid ? 'bg-success-bg/15 text-success-text' : 'bg-recessed text-text-low',
              )}
            >
              {isLengthValid ? (
                <CheckCircle2 size={12} className="text-success" />
              ) : (
                <XCircle size={12} />
              )}
              8 caractères min.
            </span>
            {confirmPassword.length > 0 && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 font-bold transition-colors',
                  isMatchValid ? 'bg-success-bg/15 text-success-text' : 'bg-error-bg/15 text-error-text',
                )}
              >
                {isMatchValid ? (
                  <CheckCircle2 size={12} className="text-success" />
                ) : (
                  <XCircle size={12} className="text-error" />
                )}
                Mots de passe identiques
              </span>
            )}
          </div>
        )}

        <Button
          type="submit"
          variant="primary"
          disabled={isSubmitting || !isOnline}
          className="mt-2 w-full shadow-accent-glow active:scale-[0.98] transition-transform"
        >
          {isSubmitting ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={18} className="animate-spin text-white" />
              Mise à jour...
            </span>
          ) : (
            'Mettre à jour le mot de passe'
          )}
        </Button>
      </form>
    </AuthLayout>
  )
}

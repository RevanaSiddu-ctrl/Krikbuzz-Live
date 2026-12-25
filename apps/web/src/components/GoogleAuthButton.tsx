import { useEffect, useRef, useState } from 'react';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiClientError } from '../lib/api';

interface GoogleAuthButtonProps {
  onSuccessRedirect: () => void;
  onErrorMessage: (message: string | null) => void;
  darkTheme?: boolean;
}

export function GoogleAuthButton({
  onSuccessRedirect,
  onErrorMessage,
  darkTheme = true,
}: GoogleAuthButtonProps) {
  const { googleClientId, loginWithGoogle } = useAuth();
  const [authenticating, setAuthenticating] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [buttonWidth, setButtonWidth] = useState(300);

  useEffect(() => {
    const updateWidth = () => {
      const measured = containerRef.current?.clientWidth ?? window.innerWidth - 96;
      const clamped = Math.max(220, Math.min(340, Math.floor(measured)));
      setButtonWidth(clamped);
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  if (!googleClientId) {
    return (
      <div
        className={`rounded-xl border px-4 py-3 text-xs ${
          darkTheme
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            : 'border-amber-200 bg-amber-50 text-amber-800'
        }`}
      >
        <div className="flex items-start gap-2">
          <AlertCircle
            className={`mt-0.5 h-4 w-4 shrink-0 ${darkTheme ? 'text-amber-400' : 'text-amber-600'}`}
          />
          <span>
            <strong>Continue with Google</strong> requires{' '}
            <code className="font-mono">GOOGLE_CLIENT_ID</code> and{' '}
            <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code> in{' '}
            <code className="font-mono">.env</code>.
          </span>
        </div>
      </div>
    );
  }

  return (
    <GoogleOAuthProvider clientId={googleClientId}>
      <div className="relative flex flex-col items-center">
        {authenticating && (
          <div
            className={`mb-2 flex items-center gap-2 text-xs ${
              darkTheme ? 'text-[#A3E635]' : 'text-emerald-700'
            }`}
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Verifying Google account...
          </div>
        )}
        <div ref={containerRef} className="flex w-full justify-center">
          <div
            className={`inline-flex items-center justify-center overflow-hidden rounded-full ${
              darkTheme ? 'bg-[#131314] ring-1 ring-[#262E27]' : ''
            }`}
            style={{ colorScheme: 'light' }}
          >
            <GoogleLogin
              onSuccess={async (credentialResponse) => {
                onErrorMessage(null);
                const idToken = credentialResponse.credential;
                if (!idToken) {
                  onErrorMessage(
                    'Google sign-in did not return a credential. Please try again.',
                  );
                  return;
                }
                setAuthenticating(true);
                try {
                  await loginWithGoogle(idToken);
                  onSuccessRedirect();
                } catch (err) {
                  if (err instanceof ApiClientError) {
                    onErrorMessage(err.message);
                  } else {
                    onErrorMessage('Google sign-in failed. Please try again.');
                  }
                } finally {
                  setAuthenticating(false);
                }
              }}
              onError={() => {
                onErrorMessage(
                  'Google sign-in was cancelled or could not be completed.',
                );
              }}
              theme={darkTheme ? 'filled_black' : 'outline'}
              shape="pill"
              size="large"
              text="continue_with"
              width={String(buttonWidth)}
            />
          </div>
        </div>
      </div>
    </GoogleOAuthProvider>
  );
}

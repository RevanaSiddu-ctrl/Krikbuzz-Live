import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface AuthFormFieldProps {
  id: string;
  label: string;
  type: 'text' | 'email' | 'password';
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
  variant?: 'dark' | 'light';
}

export function AuthFormField({
  id,
  label,
  type,
  value,
  onChange,
  placeholder,
  autoComplete,
  error,
  hint,
  disabled,
  variant = 'dark',
}: AuthFormFieldProps) {
  const [showPassword, setShowPassword] = useState(false);
  const resolvedType = type === 'password' && showPassword ? 'text' : type;
  const isDark = variant === 'dark';

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className={`block text-xs font-medium ${isDark ? 'text-zinc-300' : 'text-sm text-slate-700'}`}
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={id}
          type={resolvedType}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`w-full rounded-xl border px-3.5 py-2.5 text-sm transition focus:outline-none focus:ring-2 ${
            type === 'password' ? 'pr-11' : ''
          } ${
            isDark
              ? 'bg-[#141715] text-zinc-100 placeholder-zinc-500'
              : 'bg-white text-slate-900 placeholder-slate-400'
          } ${
            error
              ? 'border-red-500 focus:border-red-500 focus:ring-red-500/20'
              : isDark
                ? 'border-[#252B27] focus:border-[#A3E635] focus:ring-[#A3E635]/20'
                : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-600/20'
          } disabled:cursor-not-allowed disabled:opacity-60`}
        />
        {type === 'password' && (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            className={`absolute inset-y-0 right-0 flex items-center px-3 transition ${
              isDark
                ? 'text-zinc-500 hover:text-zinc-200'
                : 'text-slate-500 hover:text-slate-700'
            }`}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {error ? (
        <p id={`${id}-error`} className={`text-xs font-medium ${isDark ? 'text-red-400' : 'text-red-600'}`}>
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className={`text-xs ${isDark ? 'text-zinc-500' : 'text-slate-500'}`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

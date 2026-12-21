import React, { useState } from 'react';
import { formatIcNumber, isValidIcNumber } from '../domain/icNumber';

interface IcNumberInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  name?: string;
  ariaLabel?: string;
}

export function IcNumberInput({
  value,
  onChange,
  placeholder = 'e.g. 900101-14-5678',
  required = false,
  disabled = false,
  className = 'apple-input w-full text-[16px] md:text-[14px]',
  id,
  name,
  ariaLabel,
}: IcNumberInputProps) {
  const formatted = formatIcNumber(value);
  const digitsCount = formatted.replace(/\D/g, '').length;
  const isComplete = digitsCount === 12;

  const [touched, setTouched] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const nextFormatted = formatIcNumber(raw);
    onChange(nextFormatted);
  };

  const handleBlur = () => {
    setTouched(true);
  };

  const showError = touched && required && !isComplete;

  return (
    <div className="space-y-1">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9-]*"
        autoComplete="off"
        id={id}
        name={name}
        aria-label={ariaLabel || 'IC number'}
        placeholder={placeholder}
        value={formatted}
        onChange={handleChange}
        onBlur={handleBlur}
        disabled={disabled}
        maxLength={14}
        className={className}
      />
      {showError && (
        <div className="text-[12px] text-danger">
          IC number must be 12 digits (XXXXXX-XX-XXXX).
        </div>
      )}
    </div>
  );
}

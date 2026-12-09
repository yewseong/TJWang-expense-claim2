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
  placeholder = 'e.g. 900101-01-1234',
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
  const isValid = isComplete && isValidIcNumber(formatted);

  const [touched, setTouched] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const nextFormatted = formatIcNumber(raw);
    onChange(nextFormatted);
  };

  const handleBlur = () => {
    setTouched(true);
  };

  const showError = touched && required && (!isComplete || !isValid);

  return (
    <div className="space-y-1">
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9-]*"
        autoComplete="off"
        id={id}
        name={name}
        aria-label={ariaLabel || 'IC No.'}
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
          {!isComplete ? 'IC No. must be 12 digits.' : 'Invalid IC No. date format.'}
        </div>
      )}
    </div>
  );
}

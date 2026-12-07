import { forwardRef, useState } from "react";
import {
  TextInput as RNTextInput,
  Text,
  View,
  TextInputProps as RNTextInputProps,
} from "react-native";

interface TextInputProps extends RNTextInputProps {
  label?: string;
  error?: string;
  hint?: string;
  leadingIcon?: React.ReactNode;
  trailingElement?: React.ReactNode;
  maxCharacters?: number;
}

export const TextInput = forwardRef<RNTextInput, TextInputProps>(
  (
    {
      label,
      error,
      hint,
      leadingIcon,
      trailingElement,
      maxCharacters,
      onFocus,
      onBlur,
      value,
      className,
      ...props
    },
    ref
  ) => {
    const [isFocused, setIsFocused] = useState(false);

    const hasError = Boolean(error);

    const borderClass = hasError
      ? "border-error"
      : isFocused
      ? "border-accent"
      : "border-border";

    const bgClass = isFocused ? "bg-surface" : "bg-input";

    return (
      <View className="mb-4 w-full">
        {/* Label row */}
        {label ? (
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-label text-primary font-medium">
              {label}
            </Text>
            {maxCharacters && value !== undefined && (
              <Text className="text-caption text-secondary">
                {String(value).length}/{maxCharacters}
              </Text>
            )}
          </View>
        ) : null}

        {/* Input container */}
        <View
          className={`flex-row items-center ${bgClass} border ${borderClass} rounded-input overflow-hidden transition-colors duration-150`}
        >
          {leadingIcon && (
            <View className="pl-3 pr-1">{leadingIcon}</View>
          )}
          <RNTextInput
            ref={ref}
            className={`flex-1 px-4 py-3.5 text-body text-primary placeholder:text-secondary ${className || ""}`}
            accessibilityLabel={label}
            value={value}
            onFocus={(e) => {
              setIsFocused(true);
              onFocus?.(e);
            }}
            onBlur={(e) => {
              setIsFocused(false);
              onBlur?.(e);
            }}
            maxLength={maxCharacters}
            {...props}
          />
          {trailingElement && (
            <View className="pr-3 pl-1">{trailingElement}</View>
          )}
        </View>

        {/* Error / hint row */}
        {hasError ? (
          <Text className="text-caption text-error mt-2 font-medium" accessibilityRole="alert">
            {error}
          </Text>
        ) : hint ? (
          <Text className="text-caption text-secondary mt-2">{hint}</Text>
        ) : null}
      </View>
    );
  }
);

TextInput.displayName = "TextInput";

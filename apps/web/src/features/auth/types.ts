import type { FormEvent } from "react";

export type AuthMode = "login" | "onboard";

export type AuthFormProps = {
  submitting: boolean;
  error: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
};

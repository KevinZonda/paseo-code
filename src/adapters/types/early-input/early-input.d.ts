export interface EarlyInput {
  isShown: boolean;
  background: Promise<"dark" | "light" | null>;
  backgroundAskedAt: number;
}

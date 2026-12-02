"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useInterwovenKit } from "@initia/interwovenkit-react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { StatusIcon, StatusLine } from "@/components/status";
import { amountToInput, formatAmount, formatExact, formatTokenAuto, parseAmount, TOKEN_SYMBOL } from "@/lib/amounts";
import { msgCall, tokenCalldata, vaultCalldata } from "@/lib/msgs";
import {
  needsApproval,
  validateCompound,
  validateDeposit,
  validateEmergencyExit,
  validateMint,
  validateWithdraw,
  visibleProblem,
} from "@/lib/validation";
import { formatAprBps, rewardsOver } from "@/lib/vault-math";
import { cn } from "@/lib/utils";
import { useApp, type ConnectedAccount } from "@/hooks/use-app";
import { useTx } from "@/hooks/use-tx";
import type { AccountState, VaultSnapshot } from "@/hooks/use-vault-snapshot";

type Tab = "deposit" | "withdraw" | "compound";

type FormProps = { account: ConnectedAccount; snapshot: VaultSnapshot; state: AccountState };

export function ActionPanel({ account, snapshot }: { account: ConnectedAccount | null; snapshot: VaultSnapshot | undefined }) {
  const { openConnect } = useInterwovenKit();
  const [tab, setTab] = useState<Tab>("deposit");

  return (
    <section aria-labelledby="actions-title" className="rounded-sheet border border-rule-strong bg-sheet p-5 sm:p-6">
      <h2 id="actions-title" className="font-wide text-[17px] font-semibold text-ink">
        Manage your position
      </h2>

      {!account ? (
        <div className="mt-3">
          <p className="text-[15px] leading-relaxed text-graphite">
            Connect a wallet to mint test {TOKEN_SYMBOL}, deposit, withdraw and compound. Every action is a transaction on the local rollup.
          </p>
          <Button className="mt-5 w-full" onClick={openConnect}>
            Connect wallet
          </Button>
        </div>
      ) : !snapshot?.account ? (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Loading balances">
          <Skeleton className="h-9 w-full bg-wash" />
          <Skeleton className="h-11 w-full bg-wash" />
          <Skeleton className="h-11 w-full bg-wash" />
        </div>
      ) : (
        <>
          {snapshot.stats.paused ? (
            <StatusLine
              className="mt-4 rounded-md bg-warning/8 p-3"
              level="warn"
              label="The vault owner has paused deposits and compounding"
              detail="Withdrawals and the emergency exit still work. Pausing never locks funds in."
            />
          ) : null}
          <TabsPrimitive.Root value={tab} onValueChange={(value) => setTab(value as Tab)} className="mt-4">
            <TabsPrimitive.List aria-label="Action" className="grid grid-cols-3 rounded-md bg-wash p-0.5">
              {(["deposit", "withdraw", "compound"] as const).map((value) => (
                <TabsPrimitive.Trigger
                  key={value}
                  value={value}
                  className="h-9 rounded-[5px] text-sm font-medium text-graphite capitalize transition-colors hover:text-ink data-[state=active]:bg-sheet data-[state=active]:text-ink data-[state=active]:shadow-[0_0_0_1px_var(--rule)]"
                >
                  {value}
                </TabsPrimitive.Trigger>
              ))}
            </TabsPrimitive.List>
            <TabsPrimitive.Content value="deposit" className="mt-5 outline-none">
              <DepositForm account={account} snapshot={snapshot} state={snapshot.account} />
            </TabsPrimitive.Content>
            <TabsPrimitive.Content value="withdraw" className="mt-5 outline-none">
              <WithdrawForm account={account} state={snapshot.account} />
            </TabsPrimitive.Content>
            <TabsPrimitive.Content value="compound" className="mt-5 outline-none">
              <CompoundForm account={account} snapshot={snapshot} state={snapshot.account} />
            </TabsPrimitive.Content>
          </TabsPrimitive.Root>
        </>
      )}
    </section>
  );
}

function AmountField({
  label,
  value,
  onChange,
  available,
  availableLabel,
  onMax,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  available: bigint;
  availableLabel: string;
  onMax: () => void;
  error: string | null;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        <button
          type="button"
          onClick={onMax}
          className="text-meta text-graphite hover:text-ink"
          aria-label={`Use the maximum: ${formatAmount(available)} ${TOKEN_SYMBOL}`}
        >
          {availableLabel} <span className="text-ink tabular-nums">{formatAmount(available)}</span>{" "}
          <span className="underline decoration-rule-strong underline-offset-2">Max</span>
        </button>
      </div>
      <div className="relative mt-2">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder="0.00"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="pr-20 text-lg"
        />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-graphite">{TOKEN_SYMBOL}</span>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 flex gap-1.5 text-sm text-critical">
          <StatusIcon level="fail" className="mt-0.5" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Preview({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="mt-4 space-y-1.5 border-t border-rule pt-3 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="flex items-baseline justify-between gap-4">
          <dt className="text-graphite">{row.label}</dt>
          <dd className="text-right text-ink tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SubmitButton({ children, disabled, className }: { children: ReactNode; disabled: boolean; className?: string }) {
  const { busy } = useTx();
  return (
    <Button type="submit" className={cn("mt-5 w-full", className)} disabled={disabled || busy !== null} aria-busy={busy !== null}>
      {busy !== null ? (
        <>
          <LoaderCircle className="animate-spin" aria-hidden />
          Waiting for confirmation
        </>
      ) : (
        children
      )}
    </Button>
  );
}

function DepositForm({ account, snapshot, state }: FormProps) {
  const { config } = useApp();
  const { send } = useTx();
  const [input, setInput] = useState("");
  const amount = parseAmount(input);
  const verdict = validateDeposit({ amount, walletBalance: state.walletBalance, paused: snapshot.stats.paused, gasBalance: state.gasBalance });
  const approval = amount.ok && needsApproval(state.allowance, amount.value);
  // The pause is announced above the tabs, so it isn't repeated under the field.
  const error = snapshot.stats.paused ? null : visibleProblem(verdict, input);
  const principalAfter = amount.ok ? state.principal + state.pendingRewards + amount.value : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!verdict.ok || !amount.ok) return;
    const shown = formatExact(amount.value);
    const messages = [
      ...(approval ? [msgCall(account.initiaAddress, config.tokenAddress, tokenCalldata.approve(config.vaultAddress, amount.value))] : []),
      msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.deposit(amount.value)),
    ];
    const outcome = await send({ label: `Depositing ${shown} ${TOKEN_SYMBOL}`, success: `Deposited ${shown} ${TOKEN_SYMBOL}`, messages });
    if (outcome.status === "confirmed") setInput("");
  };

  return (
    <div>
      <form onSubmit={submit} noValidate>
        <AmountField
          label="Amount to deposit"
          value={input}
          onChange={setInput}
          available={state.walletBalance}
          availableLabel="Wallet"
          onMax={() => setInput(amountToInput(state.walletBalance))}
          error={error}
        />
        {principalAfter !== null ? (
          <Preview
            rows={[
              { label: "Principal afterwards", value: `${formatAmount(principalAfter)} ${TOKEN_SYMBOL}` },
              {
                label: `Earning at ${formatAprBps(snapshot.stats.aprBps)} APR`,
                value: `≈ ${formatTokenAuto(rewardsOver(principalAfter, snapshot.stats.aprBps, 86_400n))} a day`,
              },
              { label: "Token approval", value: approval ? "Exact amount, same transaction" : "Not needed" },
            ]}
          />
        ) : null}
        <SubmitButton disabled={!verdict.ok}>{approval ? "Approve and deposit" : "Deposit"}</SubmitButton>
        {approval ? (
          <p className="mt-2 text-meta text-graphite">
            The approval and the deposit travel in one transaction, so either both happen or neither does. Nothing is left approved afterwards.
          </p>
        ) : null}
        {state.pendingRewards > 0n && principalAfter !== null ? (
          <p className="mt-2 text-meta text-graphite">Your pending rewards are compounded into your principal in the same step.</p>
        ) : null}
      </form>
      <MintTestTokens account={account} state={state} />
    </div>
  );
}

function MintTestTokens({ account, state }: { account: ConnectedAccount; state: AccountState }) {
  const { config } = useApp();
  const { send, busy } = useTx();
  const [input, setInput] = useState("1000");
  const amount = parseAmount(input);
  const verdict = validateMint({ amount, gasBalance: state.gasBalance });
  const problem = visibleProblem(verdict, input);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!verdict.ok || !amount.ok) return;
    const shown = formatExact(amount.value);
    await send({
      label: `Minting ${shown} test ${TOKEN_SYMBOL}`,
      success: `Minted ${shown} test ${TOKEN_SYMBOL}`,
      messages: [msgCall(account.initiaAddress, config.tokenAddress, tokenCalldata.mint(account.evmAddress, amount.value))],
    });
  };

  return (
    <form onSubmit={submit} noValidate className="mt-6 border-t border-dashed border-rule-strong pt-4">
      <label htmlFor="mint-amount" className="text-sm font-medium text-ink">
        Test tokens
      </label>
      <p className="mt-0.5 text-meta text-graphite">{TOKEN_SYMBOL} is a test token anyone can mint. It has no value.</p>
      <div className="mt-2 flex gap-2">
        <div className="relative flex-1">
          <Input
            id="mint-amount"
            inputMode="decimal"
            autoComplete="off"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "mint-error" : undefined}
            className="h-9 pr-16 text-sm"
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-meta text-graphite">{TOKEN_SYMBOL}</span>
        </div>
        <Button type="submit" variant="outline" size="sm" disabled={!verdict.ok || busy !== null}>
          Mint
        </Button>
      </div>
      {problem ? (
        <p id="mint-error" role="alert" className="mt-2 text-meta text-critical">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function WithdrawForm({ account, state }: Omit<FormProps, "snapshot">) {
  const { config } = useApp();
  const { send } = useTx();
  const [input, setInput] = useState("");
  const [everything, setEverything] = useState(false);
  const available = state.principal + state.pendingRewards;
  const amount = parseAmount(input);
  const verdict = everything && available > 0n ? validateWithdraw({ amount: { ok: true, value: available }, available, gasBalance: state.gasBalance }) : validateWithdraw({ amount, available, gasBalance: state.gasBalance });
  const error = visibleProblem(verdict, everything ? "max" : input);
  const remaining = everything ? 0n : amount.ok && amount.value <= available ? available - amount.value : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!verdict.ok) return;
    if (everything) {
      const outcome = await send({
        label: `Withdrawing everything`,
        success: `Withdrew your whole position`,
        messages: [msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.withdrawAll())],
      });
      if (outcome.status === "confirmed") {
        setInput("");
        setEverything(false);
      }
      return;
    }
    if (!amount.ok) return;
    const shown = formatExact(amount.value);
    const outcome = await send({
      label: `Withdrawing ${shown} ${TOKEN_SYMBOL}`,
      success: `Withdrew ${shown} ${TOKEN_SYMBOL}`,
      messages: [msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.withdraw(amount.value))],
    });
    if (outcome.status === "confirmed") setInput("");
  };

  return (
    <div>
      <form onSubmit={submit} noValidate>
        <AmountField
          label="Amount to withdraw"
          value={input}
          onChange={(value) => {
            setInput(value);
            setEverything(false);
          }}
          available={available}
          availableLabel="In the vault"
          onMax={() => {
            setInput(amountToInput(available));
            setEverything(true);
          }}
          error={error}
        />
        {remaining !== null ? (
          <Preview
            rows={[
              { label: "Left in the vault", value: everything ? "Nothing" : `${formatAmount(remaining)} ${TOKEN_SYMBOL}` },
              {
                label: "Includes pending rewards",
                value: state.pendingRewards > 0n ? `${formatTokenAuto(state.pendingRewards)} ${TOKEN_SYMBOL}` : "None yet",
              },
            ]}
          />
        ) : null}
        <SubmitButton disabled={!verdict.ok}>{everything ? "Withdraw everything" : "Withdraw"}</SubmitButton>
        {everything ? (
          <p className="mt-2 text-meta text-graphite">
            Uses withdrawAll, so rewards that accrue while the transaction is pending come with it and nothing is left behind.
          </p>
        ) : null}
      </form>
      <EmergencyExit account={account} state={state} />
    </div>
  );
}

function EmergencyExit({ account, state }: { account: ConnectedAccount; state: AccountState }) {
  const { config } = useApp();
  const { send, busy } = useTx();
  const verdict = validateEmergencyExit({ principal: state.principal, gasBalance: state.gasBalance });
  if (state.principal === 0n) return null;

  const exit = () =>
    send({
      label: "Exiting without rewards",
      success: `Withdrew ${formatAmount(state.principal)} ${TOKEN_SYMBOL} principal`,
      messages: [msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.emergencyWithdraw())],
    });

  return (
    <div className="mt-6 border-t border-dashed border-rule-strong pt-4">
      <p className="text-sm font-medium text-ink">Emergency exit</p>
      <p className="mt-0.5 text-meta text-graphite">
        Returns your principal without touching the reward math. Use it only if a normal withdrawal fails.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="destructive" size="sm" className="mt-3" disabled={!verdict.ok || busy !== null}>
            Exit without rewards
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Exit without rewards?</AlertDialogTitle>
          <AlertDialogDescription>
            You’ll receive your principal of {formatAmount(state.principal)} {TOKEN_SYMBOL}. Your pending rewards of{" "}
            {formatTokenAuto(state.pendingRewards)} {TOKEN_SYMBOL} are forfeited and go back to the reserve. This can’t be undone; a normal
            withdrawal keeps them.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my position</AlertDialogCancel>
            <AlertDialogAction tone="destructive" onClick={() => void exit()}>
              Exit and forfeit rewards
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CompoundForm({ account, snapshot, state }: FormProps) {
  const { config } = useApp();
  const { send } = useTx();
  const verdict = validateCompound({ pending: state.pendingRewards, paused: snapshot.stats.paused, gasBalance: state.gasBalance });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!verdict.ok) return;
    await send({
      label: "Compounding rewards",
      success: "Rewards compounded into your principal",
      messages: [msgCall(account.initiaAddress, config.vaultAddress, vaultCalldata.compound(account.evmAddress))],
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <p className="text-sm text-graphite">Pending rewards</p>
      <p className="mt-1 font-expanded text-figure font-semibold tracking-tight text-ink tabular-nums">
        {formatTokenAuto(state.pendingRewards)} <span className="text-title font-normal text-graphite">{TOKEN_SYMBOL}</span>
      </p>
      <p className="mt-3 text-[15px] leading-relaxed text-graphite">
        Compounding moves pending rewards into your principal so they earn too. Anyone may compound for any depositor; it can only add to a
        position, never move funds out.
      </p>
      {!verdict.ok && !snapshot.stats.paused ? (
        <p className="mt-3 flex gap-1.5 text-sm text-graphite" role="status">
          <StatusIcon level="info" className="mt-0.5" />
          {verdict.message}
        </p>
      ) : null}
      <SubmitButton disabled={!verdict.ok}>Compound now</SubmitButton>
    </form>
  );
}

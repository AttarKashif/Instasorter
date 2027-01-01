/**
 * UCB1 Multi-Armed Bandit router for adaptive (strategy, user-agent) selection.
 * Scores each arm by:
 *   (successRate * avgCompleteness) / max(0.35, avgLatencySec) - rateLimitPenalty + explorationBonus
 */

export interface BanditArmStats {
  armId: string;
  pulls: number;
  successes: number;
  completenessSum: number;
  latencyMsSum: number;
  rateLimits: number;
  shells: number;
  lastPulledAt: number;
  lastSuccessAt: number;
  lastRateLimitAt: number;
}

export interface BanditOutcome {
  success: boolean;
  /** 0.0 (empty/failed) to 1.0 (full HD original media + carousel/MP4) */
  completeness: number;
  latencyMs: number;
  rateLimited?: boolean;
  shell?: boolean;
}

export interface BanditArmSummary extends BanditArmStats {
  successRate: number;
  avgCompleteness: number;
  avgLatencyMs: number;
  ucbScore: number;
}

const RECENT_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const EXPLORATION_C = 0.45;

export class StrategyBandit {
  private arms = new Map<string, BanditArmStats>();
  private totalPulls = 0;

  constructor(initialArmIds: string[] = []) {
    for (const id of initialArmIds) {
      this.ensureArm(id);
    }
  }

  private ensureArm(armId: string): BanditArmStats {
    let arm = this.arms.get(armId);
    if (!arm) {
      arm = {
        armId,
        pulls: 0,
        successes: 0,
        completenessSum: 0,
        latencyMsSum: 0,
        rateLimits: 0,
        shells: 0,
        lastPulledAt: 0,
        lastSuccessAt: 0,
        lastRateLimitAt: 0,
      };
      this.arms.set(armId, arm);
    }
    return arm;
  }

  public record(armId: string, outcome: BanditOutcome, now = Date.now()): void {
    const arm = this.ensureArm(armId);
    arm.pulls += 1;
    this.totalPulls += 1;
    arm.lastPulledAt = now;
    arm.latencyMsSum += Math.max(50, Math.min(30_000, outcome.latencyMs || 500));
    const clampedComp = Math.max(0, Math.min(1, outcome.completeness));
    if (outcome.success) {
      arm.successes += 1;
      arm.completenessSum += clampedComp;
      arm.lastSuccessAt = now;
    } else if (outcome.shell) {
      arm.shells += 1;
    }
    if (outcome.rateLimited) {
      arm.rateLimits += 1;
      arm.lastRateLimitAt = now;
    }
  }

  public computeScore(armId: string, now = Date.now()): number {
    const arm = this.ensureArm(armId);
    if (arm.pulls === 0) {
      // Encourage early sampling of untried arms without starving known good ones
      return 1.25;
    }
    const successRate = arm.successes / arm.pulls;
    const avgCompleteness = arm.successes > 0 ? arm.completenessSum / arm.successes : 0;
    const avgLatencySec = Math.max(0.35, arm.latencyMsSum / arm.pulls / 1000);
    const exploitation = (successRate * avgCompleteness) / avgLatencySec;

    const rateLimitRatio = arm.rateLimits / arm.pulls;
    const recent429 =
      arm.lastRateLimitAt > 0 && now - arm.lastRateLimitAt < RECENT_RATE_LIMIT_WINDOW_MS ? 0.9 : 0;
    const shellRatio = arm.shells / arm.pulls;
    const penalty = rateLimitRatio * 1.4 + recent429 + shellRatio * 0.45;

    const exploration = EXPLORATION_C * Math.sqrt(Math.log(this.totalPulls + 2) / (arm.pulls + 1));
    return exploitation - penalty + exploration;
  }

  public rank(armIds: string[], now = Date.now()): string[] {
    return [...armIds].sort((a, b) => this.computeScore(b, now) - this.computeScore(a, now));
  }

  public getSummary(now = Date.now()): BanditArmSummary[] {
    return Array.from(this.arms.values())
      .map(arm => ({
        ...arm,
        successRate: arm.pulls > 0 ? Math.round((arm.successes / arm.pulls) * 100) / 100 : 0,
        avgCompleteness:
          arm.successes > 0 ? Math.round((arm.completenessSum / arm.successes) * 100) / 100 : 0,
        avgLatencyMs: arm.pulls > 0 ? Math.round(arm.latencyMsSum / arm.pulls) : 0,
        ucbScore: Math.round(this.computeScore(arm.armId, now) * 1000) / 1000,
      }))
      .sort((a, b) => b.ucbScore - a.ucbScore);
  }

  public toJSON(): { version: 1; totalPulls: number; arms: BanditArmStats[] } {
    return {
      version: 1,
      totalPulls: this.totalPulls,
      arms: Array.from(this.arms.values()),
    };
  }

  public loadJSON(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const data = raw as { version?: number; totalPulls?: number; arms?: unknown[] };
    if (!Array.isArray(data.arms)) return;
    let total = 0;
    for (const item of data.arms) {
      if (!item || typeof item !== 'object') continue;
      const a = item as Partial<BanditArmStats>;
      if (typeof a.armId !== 'string' || !a.armId || a.armId.length > 80) continue;
      const pulls = Math.max(0, Number(a.pulls) || 0);
      total += pulls;
      this.arms.set(a.armId, {
        armId: a.armId,
        pulls,
        successes: Math.max(0, Number(a.successes) || 0),
        completenessSum: Math.max(0, Number(a.completenessSum) || 0),
        latencyMsSum: Math.max(0, Number(a.latencyMsSum) || 0),
        rateLimits: Math.max(0, Number(a.rateLimits) || 0),
        shells: Math.max(0, Number(a.shells) || 0),
        lastPulledAt: Math.max(0, Number(a.lastPulledAt) || 0),
        lastSuccessAt: Math.max(0, Number(a.lastSuccessAt) || 0),
        lastRateLimitAt: Math.max(0, Number(a.lastRateLimitAt) || 0),
      });
    }
    this.totalPulls = total;
  }
}

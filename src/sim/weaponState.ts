import type { WeaponDef } from "../content/weapons";

export const WState = {
  Ready: 0,
  Reloading: 1,
  Overheated: 2,
  Destroyed: 3,
} as const;
export type WState = (typeof WState)[keyof typeof WState];

/** Deterministic per-mount weapon state; identical on host and predicting client. */
export class WeaponState {
  ammo: number;
  state: WState = WState.Ready;
  timer = 0; // remaining reload/overheat time
  cooldown = 0; // time until next shot allowed
  sinceFire = 99;
  refillAcc = 0;
  /** durability; at 0 the weapon is offline until the mech respawns */
  hp: number;
  /** swap chassis: false while the weapon sits in the inactive set, so bringing it out unloads it */
  armed = true;

  constructor(public def: WeaponDef) {
    this.ammo = def.clip;
    this.hp = def.hp;
  }

  /** Advance one tick; returns number of shots fired this tick. */
  /** `speed` scales reload and recharge timers (the loader bonus), not the rate of fire */
  step(dt: number, trigger: boolean, reload: boolean, disabled: boolean, speed = 1): number {
    const d = this.def;
    if (disabled) {
      this.state = WState.Destroyed;
      return 0;
    }
    if (this.state === WState.Destroyed) this.state = WState.Ready;
    this.cooldown -= dt;
    this.sinceFire += dt;
    let shots = 0;

    if (this.state === WState.Reloading || this.state === WState.Overheated) {
      this.timer -= dt * speed;
      if (this.timer <= 0) {
        this.timer = 0;
        this.ammo = d.clip;
        this.state = WState.Ready;
        this.refillAcc = 0;
      }
    } else {
      if (reload && d.reload === "full" && this.ammo < d.clip) {
        this.state = WState.Reloading;
        this.timer = d.reloadTime;
      } else {
        if (trigger) {
          while (this.cooldown <= 0 && this.ammo > 0 && shots < 4) {
            this.ammo--;
            shots++;
            this.cooldown += 1 / d.fireRate;
            this.sinceFire = 0;
          }
          if (this.ammo <= 0 && !(d.reload === "partial" && d.overheat === false)) {
            this.state = d.reload === "full" ? WState.Reloading : WState.Overheated;
            this.timer = d.reloadTime;
            this.refillAcc = 0;
          }
        }
        if (this.state === WState.Ready && d.reload === "partial" && this.ammo < d.clip && this.sinceFire >= (d.refillDelay ?? 1)) {
          this.refillAcc += (d.refillRate ?? 1) * dt * speed;
          while (this.refillAcc >= 1 && this.ammo < d.clip) {
            this.ammo++;
            this.refillAcc -= 1;
          }
          if (this.ammo >= d.clip) this.refillAcc = 0;
        }
      }
    }
    if (this.cooldown < 0 && !trigger) this.cooldown = 0;
    if (this.cooldown < -dt) this.cooldown = 0;
    return shots;
  }

  serialize(): number[] {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return [this.ammo, this.state, r(this.timer), r(this.cooldown), r(Math.min(this.sinceFire, 99)), r(this.refillAcc), Math.ceil(this.hp), this.armed ? 1 : 0];
  }

  load(a: number[]): void {
    this.ammo = a[0];
    this.state = a[1] as WState;
    this.timer = a[2];
    this.cooldown = a[3];
    this.sinceFire = a[4];
    this.refillAcc = a[5];
    this.hp = a[6] ?? this.hp;
    this.armed = a[7] !== 0;
  }

  /** swapped in: empty, and reloading from scratch (trickle-refill weapons start refilling from empty) */
  unload(): void {
    const d = this.def;
    this.ammo = 0;
    this.refillAcc = 0;
    this.sinceFire = 0;
    this.cooldown = 0;
    if (d.reload === "partial" && d.overheat === false) {
      this.state = WState.Ready;
    } else {
      this.state = d.reload === "full" ? WState.Reloading : WState.Overheated;
      this.timer = d.reloadTime;
    }
  }

  /** 0..1 progress for HUD */
  fraction(): number {
    if (this.state === WState.Reloading || this.state === WState.Overheated) return 1 - this.timer / this.def.reloadTime;
    return this.ammo / this.def.clip;
  }
}

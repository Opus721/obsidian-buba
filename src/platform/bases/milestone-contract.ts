import type { TFile } from 'obsidian';
import type { FieldSchema } from '../../core/bases/fields.ts';
import type { MilestoneRef } from '../../core/bases/milestone.ts';
export type { MilestoneRef } from '../../core/bases/milestone.ts';

declare const milestoneToken: unique symbol;
/** Opaque, same-service snapshot capability. Writers compare its actual preimages inside the native mutation. */
export interface MilestoneToken {
  readonly [milestoneToken]: true;
}
export type MilestoneReason =
  'locked' | 'changed' | 'binding' | 'project' | 'assignment' | 'referenced' | 'access' | 'newer' | 'missing';
export interface MilestoneBinding {
  baseId: string;
  side: 'task' | 'project';
  projectsBase: string;
  catalogBase: string;
  ownerField: string;
  field: FieldSchema;
}
export interface MilestoneItem {
  ref: MilestoneRef;
  project: MilestoneRef;
  file: TFile;
  title: string;
  due?: string;
  dueField?: FieldSchema;
  archived: boolean;
  counts: { total: number; done: number };
  expected: MilestoneToken;
}
export interface MilestoneTaskItem {
  ref: MilestoneRef;
  file: TFile;
  title: string;
  done: boolean;
}
export type MilestoneEligibility =
  | { kind: 'eligible'; readonly: boolean; expected: MilestoneToken; projectsBase: string }
  | { kind: 'ready'; readonly: boolean; expected: MilestoneToken; binding: MilestoneBinding }
  | { kind: 'held' | 'unavailable'; readonly: true; reason: MilestoneReason };
export type MilestoneTaskSnapshot =
  | {
      kind: 'empty';
      project: MilestoneRef | null;
      binding: MilestoneBinding;
      readonly: boolean;
      expected: MilestoneToken;
    }
  | {
      kind: 'value';
      project: MilestoneRef;
      binding: MilestoneBinding;
      value: MilestoneItem;
      readonly: boolean;
      expected: MilestoneToken;
    }
  | {
      kind: 'held';
      project: MilestoneRef | null;
      binding: MilestoneBinding | null;
      display?: string;
      readonly: true;
      reason: MilestoneReason;
    };
export type MilestoneListSnapshot =
  | {
      kind: 'ready';
      project: MilestoneRef;
      binding: MilestoneBinding;
      items: MilestoneItem[];
      readonly: boolean;
      expected: MilestoneToken;
    }
  | { kind: 'held'; readonly: true; reason: MilestoneReason };
export type MilestoneTasksSnapshot =
  | {
      kind: 'ready';
      items: MilestoneTaskItem[];
      counts: { total: number; done: number };
      readonly: boolean;
      expected: MilestoneToken;
    }
  | { kind: 'held'; readonly: true; reason: MilestoneReason };
export interface MilestoneStageBinding {
  projectsBase: string;
  catalogBase: string;
  ownerField: string;
  dueField?: string;
}
export type MilestoneStageSnapshot =
  | { kind: 'none' }
  | {
      kind: 'ready';
      value: MilestoneItem;
      binding: MilestoneStageBinding;
      readonly: boolean;
      expected: MilestoneToken;
    }
  | { kind: 'held'; readonly: true; reason: MilestoneReason };
export interface MilestoneWriteReceipt {
  changed: boolean;
  /** Existing native backup entry path, when Undo is available. No independent transaction ledger. */
  undo?: string;
  ref?: MilestoneRef;
}
export interface MilestoneService {
  /** Same-instance native receipt, applied through the existing module Undo stack. */
  undo(receipt: MilestoneWriteReceipt): Promise<void>;
  describeBinding(baseId: string): MilestoneEligibility;
  describeMilestone(stage: MilestoneRef): MilestoneStageSnapshot;
  ensureProperty(
    baseId: string,
    options: { label?: string; expected: MilestoneToken },
  ): Promise<MilestoneBinding>;
  listForProject(project: MilestoneRef, options?: { includeArchived?: boolean }): MilestoneListSnapshot;
  currentForTask(task: MilestoneRef): MilestoneTaskSnapshot;
  tasksForMilestone(stage: MilestoneRef): MilestoneTasksSnapshot;
  createForProject(
    project: MilestoneRef,
    options: { title: string; due?: string; expected: MilestoneToken },
  ): Promise<MilestoneWriteReceipt>;
  assign(
    task: MilestoneRef,
    stage: MilestoneRef | null,
    options: { expected: MilestoneToken; stageExpected?: MilestoneToken },
  ): Promise<MilestoneWriteReceipt>;
  rename(
    stage: MilestoneRef,
    title: string,
    options: { expected: MilestoneToken },
  ): Promise<MilestoneWriteReceipt>;
  archive(stage: MilestoneRef, options: { expected: MilestoneToken }): Promise<MilestoneWriteReceipt>;
  restore(stage: MilestoneRef, options: { expected: MilestoneToken }): Promise<MilestoneWriteReceipt>;
  removeEmpty(stage: MilestoneRef, options: { expected: MilestoneToken }): Promise<MilestoneWriteReceipt>;
}

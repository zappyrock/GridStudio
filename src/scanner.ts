import type { EngineType } from './types';

export interface ScanResult {
  valid: boolean;
  error?: string;
  detectedEngine: EngineType;
  isOpenSourceLocked: boolean;
  badgeLabel: string;
}

const MAX_FREE_BYTES = 100 * 1024 * 1024; // 100MB

export async function scanGameFile(file: File): Promise<ScanResult> {
  if (file.size > MAX_FREE_BYTES) {
    return {
      valid: false,
      error: `File is ${(file.size / (1024 * 1024)).toFixed(1)}MB. Free uploads must be under 100MB.`,
      detectedEngine: 'html',
      isOpenSourceLocked: false,
      badgeLabel: 'Error',
    };
  }

  const name = file.name.toLowerCase();

  // 1. Direct Scratch (.sb3)
  if (name.endsWith('.sb3')) {
    return {
      valid: true,
      detectedEngine: 'scratch',
      isOpenSourceLocked: true,
      badgeLabel: 'Scratch (.sb3) • Free / Open Source',
    };
  }

  // 2. Direct PenguinMod (.pmp)
  if (name.endsWith('.pmp')) {
    return {
      valid: true,
      detectedEngine: 'penguinmod',
      isOpenSourceLocked: true,
      badgeLabel: 'PenguinMod (.pmp) • Free / Open Source',
    };
  }

  // 3. HTML File Inspection (Simply Studio vs. Packaged Scratch vs. HTML5)
  if (name.endsWith('.html') || name.endsWith('.htm')) {
    const content = await file.text();

    if (content.includes('Simply Studio') || content.includes('SimplyScript')) {
      return {
        valid: true,
        detectedEngine: 'simply',
        isOpenSourceLocked: false,
        badgeLabel: 'Simply Studio (.html)',
      };
    }

    const isPackagedScratch =
      content.includes('tw-progress-bar') ||
      content.includes('sc-monitor-root') ||
      content.includes('scratch-vm');

    const isPenguinMod =
      content.includes('PenguinMod') || content.includes('penguinmod');

    if (isPenguinMod) {
      return {
        valid: true,
        detectedEngine: 'penguinmod',
        isOpenSourceLocked: true,
        badgeLabel: 'Packaged PenguinMod HTML • Free / Open Source',
      };
    }

    if (isPackagedScratch) {
      return {
        valid: true,
        detectedEngine: 'scratch',
        isOpenSourceLocked: true,
        badgeLabel: 'Packaged Scratch HTML • Free / Open Source',
      };
    }

    return {
      valid: true,
      detectedEngine: 'html',
      isOpenSourceLocked: false,
      badgeLabel: 'HTML5 / WebGL',
    };
  }

  return {
    valid: false,
    error: 'Unsupported format. Please upload .html, .sb3, or .pmp (or use External Link mode).',
    detectedEngine: 'html',
    isOpenSourceLocked: false,
    badgeLabel: 'Unsupported',
  };
}

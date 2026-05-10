import { describe, it, expect, beforeEach } from 'vitest';
import { GateType, EventType } from '../types/index.js';
import { PropertiesConfigurator } from './properties-configurator.js';
import type { StepEvent } from '../types/index.js';

describe('PropertiesConfigurator.execute()', () => {
  let configurator: PropertiesConfigurator;

  beforeEach(() => {
    configurator = new PropertiesConfigurator();
  });

  function makeEvent(payload: Record<string, unknown>): StepEvent<unknown> {
    return {
      eventType: EventType.DefaultsApplied,
      ingestionId: 'test-ingestion',
      stepNumber: 6,
      timestamp: new Date().toISOString(),
      payload,
    };
  }

  it('unknown rec type code produces HALT gate result', async () => {
    const result = await configurator.execute('test-ingestion', makeEvent({ recTypeCode: 'X99' }));

    expect(result.gateResult).toBeDefined();
    expect(result.gateResult!.action).toBe('HALT');
    expect(result.gateResult!.gate).toBe(GateType.GATE_A);
  });

  it('valid rec type produces PAUSE for wizard form', async () => {
    const result = await configurator.execute(
      'test-ingestion',
      makeEvent({ recTypeCode: 'C1', detectedFormat: 'MT940' }),
    );

    expect(result.gateResult).toBeDefined();
    expect(result.gateResult!.action).toBe('PAUSE');
    expect(result.gateResult!.gate).toBe(GateType.GATE_B);
  });

  it('re-execution with wizard form values produces PAUSE for settings summary', async () => {
    const result = await configurator.execute(
      'test-ingestion',
      makeEvent({
        recTypeCode: 'C1',
        detectedFormat: 'MT940',
        gateResolution: {
          wizardFormValues: {
            writeOffsEnabled: true,
            writeOffThreshold: 100,
            amountTolerance: 0,
            dateTolerance: 0,
          },
        },
      }),
    );

    expect(result.gateResult).toBeDefined();
    expect(result.gateResult!.action).toBe('PAUSE');
    expect(result.gateResult!.gate).toBe(GateType.GATE_B);
  });

  it('re-execution with wizard form values and settings confirmation produces CONTINUE', async () => {
    const result = await configurator.execute(
      'test-ingestion',
      makeEvent({
        recTypeCode: 'C1',
        detectedFormat: 'MT940',
        gateResolution: {
          wizardFormValues: {
            writeOffsEnabled: true,
            writeOffThreshold: 100,
            amountTolerance: 0,
            dateTolerance: 0,
          },
          settingsSummaryConfirmed: true,
        },
      }),
    );

    expect(result.gateResult).toBeUndefined();
  });
});

import { GateType } from '../types/index.js';
import type { GateResult } from '../types/index.js';
import { PropertiesConfigurator } from './properties-configurator.js';
import { registerStepExecutor } from './orchestrator.js';
import { registerStepGates } from './gate-evaluator.js';
import { resolveCategory } from './rec-type-visibility-matrix.js';

// Register the PropertiesConfigurator as step 7 executor
const propertiesConfigurator = new PropertiesConfigurator();
registerStepExecutor(propertiesConfigurator);

// Register gate conditions for step 7
registerStepGates({
  stepNumber: 7,
  gateA: {
    gateType: GateType.GATE_A,
    evaluate: (results): GateResult => {
      const recTypeCode = results.recTypeCode as string | undefined;
      if (recTypeCode && resolveCategory(recTypeCode) === null) {
        return { action: 'HALT', gate: GateType.GATE_A, reason: `Unknown rec type: ${recTypeCode}` };
      }
      return { action: 'CONTINUE', gate: GateType.GATE_A, reason: 'Rec type valid' };
    },
  },
  gateB: {
    gateType: GateType.GATE_B,
    evaluate: (results): GateResult => {
      if (results.requiresWizardForm) {
        return { action: 'PAUSE', gate: GateType.GATE_B, reason: 'Properties wizard form required' };
      }
      return { action: 'CONTINUE', gate: GateType.GATE_B, reason: 'No wizard form needed' };
    },
  },
});

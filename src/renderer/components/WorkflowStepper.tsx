import { Check } from 'lucide-react';

export interface WorkflowStep {
  label: string;
  description: string;
}

interface WorkflowStepperProps {
  steps: readonly WorkflowStep[];
  currentStep: number;
  label: string;
}

export function WorkflowStepper({ steps, currentStep, label }: WorkflowStepperProps) {
  return (
    <ol className="workflow-stepper" aria-label={label}>
      {steps.map(({ label: stepLabel, description }, index) => {
        const number = index + 1;
        const complete = number < currentStep;
        return (
          <li
            key={`${number}-${stepLabel}`}
            className={number === currentStep ? 'is-current' : complete ? 'is-complete' : undefined}
            aria-current={number === currentStep ? 'step' : undefined}
          >
            <span className="workflow-stepper__number" aria-hidden="true">
              {complete ? <Check size={14} strokeWidth={2.5} /> : number}
            </span>
            <div className="workflow-stepper__copy">
              <strong>{stepLabel}</strong>
              <small>{description}</small>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

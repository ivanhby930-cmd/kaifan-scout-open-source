'use strict';

const SCENARIO_NAMES = ['conservative', 'baseline', 'optimistic'];
const SCENARIO_STATISTICS = {
  conservative: 'min',
  baseline: 'median',
  optimistic: 'max',
};

const METRIC_REQUIREMENTS = {
  dailyRevenue: ['dailyCustomerCount'],
  monthlyRevenue: ['dailyCustomerCount', 'operatingDaysPerMonth'],
  revenuePerSqmPerMonth: [
    'dailyCustomerCount',
    'operatingDaysPerMonth',
    'areaSqm',
  ],
  laborEfficiency: [
    'dailyCustomerCount',
    'operatingDaysPerMonth',
    'employeeCount',
  ],
  laborCostRate: [
    'dailyCustomerCount',
    'operatingDaysPerMonth',
    'monthlyLaborCost',
  ],
  rentCostRate: [
    'dailyCustomerCount',
    'operatingDaysPerMonth',
    'monthlyRent',
  ],
};

const NUMBER_RULES = {
  averageTicket: {max: 10000},
  dailyCustomerCount: {max: 100000, integer: true},
  operatingDaysPerMonth: {max: 31, integer: true},
  areaSqm: {max: 100000},
  employeeCount: {max: 10000, integer: true},
  monthlyLaborCost: {max: 1000000000},
  monthlyRent: {max: 1000000000},
};

function metric(value, unit, formula, inputs, confidence) {
  return {
    value,
    unit,
    basis: {formula, inputs},
    confidence,
  };
}

function isPresent(value) {
  return value !== undefined
    && value !== null
    && !(typeof value === 'string' && value.trim() === '');
}

function validationError(field, code, message) {
  return {field, code, message};
}

function finiteNumber(rawValue) {
  if (
    typeof rawValue !== 'number'
    && typeof rawValue !== 'string'
  ) {
    return null;
  }
  const value = Number(rawValue);
  return Number.isFinite(value) ? value : null;
}

function validateNumber(rawValue, field, rule, errors) {
  if (!isPresent(rawValue)) return undefined;
  const value = finiteNumber(rawValue);
  if (value === null) {
    errors.push(validationError(
      field,
      'NOT_FINITE_NUMBER',
      `${field} 必须是有限数字`,
    ));
    return undefined;
  }
  if (value < 0 || value > rule.max) {
    errors.push(validationError(
      field,
      'OUT_OF_RANGE',
      `${field} 必须在 0 至 ${rule.max} 之间`,
    ));
    return undefined;
  }
  if (rule.integer && !Number.isInteger(value)) {
    errors.push(validationError(
      field,
      'NOT_INTEGER',
      `${field} 必须是整数`,
    ));
    return undefined;
  }
  return value;
}

function normalizeInput(rawInput) {
  const errors = [];
  if (
    rawInput === null
    || typeof rawInput !== 'object'
    || Array.isArray(rawInput)
  ) {
    return {
      input: {},
      errors: [validationError('input', 'INVALID_OBJECT', 'input 必须是对象')],
    };
  }

  const input = {};
  const averageTicket = validateNumber(
    rawInput.averageTicket,
    'averageTicket',
    NUMBER_RULES.averageTicket,
    errors,
  );
  if (averageTicket !== undefined) input.averageTicket = averageTicket;

  if (isPresent(rawInput.signatureDishPrices)) {
    if (!Array.isArray(rawInput.signatureDishPrices)) {
      errors.push(validationError(
        'signatureDishPrices',
        'INVALID_ARRAY',
        'signatureDishPrices 必须是数组',
      ));
    } else {
      input.signatureDishPrices = [];
      rawInput.signatureDishPrices.forEach((rawPrice, index) => {
        const field = `signatureDishPrices[${index}]`;
        const price = validateNumber(
          rawPrice,
          field,
          NUMBER_RULES.averageTicket,
          errors,
        );
        if (price !== undefined) input.signatureDishPrices.push(price);
      });
    }
  }

  for (const field of [
    'dailyCustomerCount',
    'operatingDaysPerMonth',
    'areaSqm',
    'employeeCount',
    'monthlyLaborCost',
    'monthlyRent',
  ]) {
    const value = validateNumber(
      rawInput[field],
      field,
      NUMBER_RULES[field],
      errors,
    );
    if (value !== undefined) input[field] = value;
  }
  return {input, errors};
}

function median(sortedValues) {
  const middle = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) return sortedValues[middle];
  return (sortedValues[middle - 1] + sortedValues[middle]) / 2;
}

function averageTickets(input) {
  if (isPresent(input.averageTicket)) {
    const known = {
      value: input.averageTicket,
      provenance: 'known_average_ticket',
      confidence: 'high',
      basis: {input: 'averageTicket'},
    };
    return Object.fromEntries(SCENARIO_NAMES.map((name) => [name, known]));
  }

  const prices = (Array.isArray(input.signatureDishPrices)
    ? input.signatureDishPrices
    : [])
    .slice(0, 3)
    .sort((left, right) => left - right);
  if (!prices.length) {
    return Object.fromEntries(SCENARIO_NAMES.map((name) => [name, null]));
  }

  const values = {
    conservative: prices[0],
    baseline: median(prices),
    optimistic: prices[prices.length - 1],
  };
  return Object.fromEntries(SCENARIO_NAMES.map((name) => [
    name,
    {
      value: values[name],
      provenance: 'menu_signature_prices',
      confidence: 'low',
      basis: {
        input: 'signatureDishPrices',
        prices,
        statistic: SCENARIO_STATISTICS[name],
      },
    },
  ]));
}

function missingFor(input, averageTicket, metricName, requirements) {
  const missing = [];
  if (!averageTicket) missing.push('averageTicketOrSignatureDishPrices');
  for (const field of requirements) {
    if (!isPresent(input[field])) missing.push(field);
  }
  if (
    metricName === 'revenuePerSqmPerMonth'
    && input.areaSqm === 0
  ) {
    missing.push('positiveAreaSqm');
  }
  if (
    metricName === 'laborEfficiency'
    && input.employeeCount === 0
  ) {
    missing.push('positiveEmployeeCount');
  }
  return missing;
}

function buildScenario(input, averageTicket) {
  const metrics = {};
  const missingInputs = {};
  for (const [metricName, requirements] of Object.entries(METRIC_REQUIREMENTS)) {
    const missing = missingFor(input, averageTicket, metricName, requirements);
    if (missing.length) missingInputs[metricName] = missing;
  }

  if (!missingInputs.dailyRevenue) {
    const dailyRevenue = averageTicket.value * input.dailyCustomerCount;
    metrics.dailyRevenue = metric(
      dailyRevenue,
      'CNY/day',
      'averageTicket * dailyCustomerCount',
      {
        averageTicket: averageTicket.value,
        dailyCustomerCount: input.dailyCustomerCount,
      },
      averageTicket.confidence,
    );
  }
  if (!missingInputs.monthlyRevenue) {
    const dailyRevenue = metrics.dailyRevenue.value;
    metrics.monthlyRevenue = metric(
      dailyRevenue * input.operatingDaysPerMonth,
      'CNY/month',
      'dailyRevenue * operatingDaysPerMonth',
      {
        dailyRevenue,
        operatingDaysPerMonth: input.operatingDaysPerMonth,
      },
      averageTicket.confidence,
    );
  }
  if (metrics.monthlyRevenue && metrics.monthlyRevenue.value === 0) {
    if (!missingInputs.laborCostRate) {
      missingInputs.laborCostRate = ['positiveMonthlyRevenue'];
    }
    if (!missingInputs.rentCostRate) {
      missingInputs.rentCostRate = ['positiveMonthlyRevenue'];
    }
  }
  if (!missingInputs.revenuePerSqmPerMonth) {
    const monthlyRevenue = metrics.monthlyRevenue.value;
    metrics.revenuePerSqmPerMonth = metric(
      monthlyRevenue / input.areaSqm,
      'CNY/sqm/month',
      'monthlyRevenue / areaSqm',
      {
        monthlyRevenue,
        areaSqm: input.areaSqm,
      },
      averageTicket.confidence,
    );
  }
  if (!missingInputs.laborEfficiency) {
    const monthlyRevenue = metrics.monthlyRevenue.value;
    metrics.laborEfficiency = metric(
      monthlyRevenue / input.employeeCount,
      'CNY/person/month',
      'monthlyRevenue / employeeCount',
      {
        monthlyRevenue,
        employeeCount: input.employeeCount,
      },
      averageTicket.confidence,
    );
  }
  if (!missingInputs.laborCostRate) {
    const monthlyRevenue = metrics.monthlyRevenue.value;
    metrics.laborCostRate = metric(
      input.monthlyLaborCost / monthlyRevenue,
      'ratio',
      'monthlyLaborCost / monthlyRevenue',
      {
        monthlyLaborCost: input.monthlyLaborCost,
        monthlyRevenue,
      },
      averageTicket.confidence,
    );
  }
  if (!missingInputs.rentCostRate) {
    const monthlyRevenue = metrics.monthlyRevenue.value;
    metrics.rentCostRate = metric(
      input.monthlyRent / monthlyRevenue,
      'ratio',
      'monthlyRent / monthlyRevenue',
      {
        monthlyRent: input.monthlyRent,
        monthlyRevenue,
      },
      averageTicket.confidence,
    );
  }

  return {
    averageTicket,
    metrics,
    availableMetrics: Object.keys(metrics),
    missingInputs,
  };
}

function estimateBusiness(input = {}) {
  const normalized = normalizeInput(input);
  const tickets = averageTickets(normalized.input);
  return {
    validationErrors: normalized.errors,
    scenarios: Object.fromEntries(SCENARIO_NAMES.map((name) => [
      name,
      buildScenario(normalized.input, tickets[name]),
    ])),
  };
}

module.exports = {
  estimateBusiness,
};

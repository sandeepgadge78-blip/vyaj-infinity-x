// Synthetic Marathi Demo Sandbox Dataset Generator for Safe Manual QA.
// Stages ONLY into an isolated demo-sandbox stream — never touches real owner financial records.

import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {shiftIsoDate, type BusinessEvent} from './events.js';

export function buildDemoSandboxEvents(today: string): readonly BusinessEvent[] {
  const month = today.slice(0, 7);
  const start = `${month}-01`;
  const effectiveToday = today >= start ? today : start;
  const tomorrow = shiftIsoDate(effectiveToday, 1);
  const inThreeDays = shiftIsoDate(effectiveToday, 3);

  const events: BusinessEvent[] = [
    {
      kind: 'business.profile',
      id: 'demo_bp_1',
      date: start,
      profile: {
        name: 'अद्विक फायनान्स (डेमो सँडबॉक्स)',
        ownerName: 'डेमो मालक',
        address: 'मुंबई, महाराष्ट्र',
        upiId: 'demo@okaxis',
        selfWaNumber: '9800000000',
        defaultRate: '3',
        autoCashbookLink: true
      }
    },
    {
      kind: 'cashbook.entry',
      id: 'demo_cb_open',
      date: start,
      classification: 'opening_balance',
      medium: 'cash',
      amount: parseRupees('250000'),
      category: 'आरंभी रोख शिल्लक',
      note: 'डेमो सँडबॉक्स भांडवल'
    },
    {
      kind: 'profile.create',
      id: 'demo_g1',
      date: start,
      profileId: 'demo_guar_1',
      role: 'guarantor',
      fields: {
        name: 'राजेश देशमुख (जामीनदार)',
        mobile: '9822001122',
        jobType: 'govt',
        companyDept: 'BMC',
        retirementDate: '2035-05-31',
        note: 'डेमो जामीनदार',
        guarantorText: '',
        extraGuarantorsText: ''
      }
    },
    {
      kind: 'profile.create',
      id: 'demo_c1',
      date: start,
      profileId: 'demo_cust_1',
      role: 'customer',
      fields: {
        name: 'किरण पाटील (डेमो)',
        mobile: '9876543210',
        jobType: 'govt',
        companyDept: 'बेस्ट / महापालिका',
        retirementDate: '2032-08-31',
        note: 'नियमित ग्राहक',
        guarantorText: 'राजेश देशमुख',
        extraGuarantorsText: ''
      }
    },
    {
      kind: 'profile.create',
      id: 'demo_c2',
      date: start,
      profileId: 'demo_cust_2',
      role: 'customer',
      fields: {
        name: 'मीरा जोशी (डेमो)',
        mobile: '9876543211',
        jobType: 'business',
        companyDept: 'कापड दुकान',
        retirementDate: '',
        note: '',
        guarantorText: '',
        extraGuarantorsText: ''
      }
    },
    {
      kind: 'profile.create',
      id: 'demo_c3',
      date: start,
      profileId: 'demo_cust_3',
      role: 'customer',
      fields: {
        name: 'अमित शिंदे (डेमो)',
        mobile: '9876543212',
        jobType: 'private',
        companyDept: 'लॉजिस्टिक्स',
        retirementDate: '',
        note: '',
        guarantorText: '',
        extraGuarantorsText: ''
      }
    },
    {
      kind: 'guarantor.link',
      id: 'demo_gl_1',
      date: start,
      customerId: 'demo_cust_1',
      guarantorId: 'demo_guar_1',
      accountId: null
    },
    {
      kind: 'loan.open',
      id: 'demo_ln_1',
      date: start,
      accountId: 'DEMO_LN1',
      customerId: 'demo_cust_1',
      label: 'मुख्य कर्ज (Reducing 3%)',
      principal: parseRupees('50000'),
      terms: {rate: parseRate('3'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
      medium: 'cash',
      compoundEnabled: false,
      interestDay: 5,
      lateFeePerDay: parseRupees('20')
    },
    {
      kind: 'loan.open',
      id: 'demo_ln_2',
      date: start,
      accountId: 'DEMO_LN2',
      customerId: 'demo_cust_2',
      label: 'दुकान कर्ज (निश्चित ₹2,000)',
      principal: parseRupees('40000'),
      terms: {rate: parseRate('5'), period: 'monthly', method: 'flat', flatBase: parseRupees('40000'), fixedMonthly: parseRupees('2000')},
      medium: 'bank',
      compoundEnabled: true
    },
    {
      kind: 'loan.open',
      id: 'demo_ln_3',
      date: start,
      accountId: 'DEMO_LN3',
      customerId: 'demo_cust_3',
      label: 'लहान कर्ज (2.5%)',
      principal: parseRupees('20000'),
      terms: {rate: parseRate('2.5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
      medium: 'cash',
      compoundEnabled: false
    },
    {
      kind: 'loan.assess',
      id: 'demo_as_1',
      date: start,
      accountId: 'DEMO_LN1',
      month
    },
    {
      kind: 'loan.assess',
      id: 'demo_as_2',
      date: start,
      accountId: 'DEMO_LN2',
      month
    },
    {
      kind: 'loan.payment',
      id: 'demo_pay_1',
      date: effectiveToday,
      accountId: 'DEMO_LN1',
      amount: parseRupees('1500'),
      medium: 'upi',
      allocationOrder: DEFAULT_ALLOCATION_ORDER,
      note: 'डेमो UPI वसुली Ref 434000111222'
    },
    {
      kind: 'loan.payment',
      id: 'demo_pay_2',
      date: effectiveToday,
      accountId: 'DEMO_LN2',
      amount: parseRupees('1000'),
      medium: 'cash',
      allocationOrder: DEFAULT_ALLOCATION_ORDER,
      note: 'अर्धवट रोख वसुली'
    },
    {
      kind: 'udhaari.open',
      id: 'demo_ud_1',
      date: start,
      accountId: 'DEMO_UD1',
      customerId: 'demo_cust_2',
      label: 'तात्पुरती उधारी',
      amount: parseRupees('8000'),
      medium: 'cash',
      note: '१० दिवसांसाठी'
    },
    {
      kind: 'udhaari.repay',
      id: 'demo_ud_rep_1',
      date: effectiveToday,
      accountId: 'DEMO_UD1',
      amount: parseRupees('3000'),
      medium: 'upi',
      note: 'अंशतः परतफेड'
    },
    {
      kind: 'promise.create',
      id: 'demo_pr_1',
      date: effectiveToday,
      promiseId: 'demo_prom_1',
      customerId: 'demo_cust_2',
      accountId: 'DEMO_LN2',
      dueDate: effectiveToday,
      expectedAmount: parseRupees('1000'),
      note: 'उर्वरित व्याज आज देणार'
    },
    {
      kind: 'promise.create',
      id: 'demo_pr_2',
      date: effectiveToday,
      promiseId: 'demo_prom_2',
      customerId: 'demo_cust_3',
      accountId: 'DEMO_LN3',
      dueDate: tomorrow,
      expectedAmount: parseRupees('500'),
      note: 'उद्या सकाळी जमा करणार'
    },
    {
      kind: 'promise.create',
      id: 'demo_pr_3',
      date: effectiveToday,
      promiseId: 'demo_prom_3',
      customerId: 'demo_cust_2',
      accountId: null,
      dueDate: inThreeDays,
      expectedAmount: parseRupees('5000'),
      note: 'उधारी परतफेड वायदा'
    }
  ];
  events.sort((a, b) => a.date.localeCompare(b.date));
  return Object.freeze(events);
}

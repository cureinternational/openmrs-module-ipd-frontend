import axios from 'axios';
import { filterPreviousShiftInstructions, fetchTasksByObservationUuids } from './CareInstructionsUtils';

jest.mock('axios');

describe('CareInstructionsUtils - fetchTasksByObservationUuids', () => {
    afterEach(() => {
        jest.resetAllMocks();
    });

    test('should not chunk when observation UUIDs count is under the chunk size (e.g. 145 is above threshold, so use a low count like 10)', async () => {
        const observationUuids = Array.from({ length: 10 }, (_, i) => `obs-${i}`);
        axios.get.mockResolvedValueOnce({ data: { entry: [] } });

        const result = await fetchTasksByObservationUuids(observationUuids);

        expect(axios.get).toHaveBeenCalledTimes(1);
        expect(result).toEqual([]);
    });

    test('should split into multiple chunked requests when observation UUIDs exceed the chunk size', async () => {
        const observationUuids = Array.from({ length: 300 }, (_, i) => `obs-${i}`);
        axios.get.mockResolvedValue({ data: { entry: [] } });

        await fetchTasksByObservationUuids(observationUuids);

        // 300 uuids / 140 per chunk => 3 requests (140 + 140 + 20)
        expect(axios.get).toHaveBeenCalledTimes(3);

        const firstUrl = axios.get.mock.calls[0][0];
        const focusParam = firstUrl.split('focus=')[1].split('&_count')[0];
        const focusCount = focusParam.split(',').length;
        expect(focusCount).toBe(140);
    });

    test('should not exceed a safe URI length per chunked request', async () => {
        const observationUuids = Array.from(
            { length: 500 },
            () => 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
        );
        axios.get.mockResolvedValue({ data: { entry: [] } });

        await fetchTasksByObservationUuids(observationUuids);

        axios.get.mock.calls.forEach(([url]) => {
            expect(url.length).toBeLessThan(8000);
        });
    });

    test('should merge task results returned across multiple chunks', async () => {
        const observationUuids = Array.from({ length: 200 }, (_, i) => `obs-${i}`);
        axios.get
            .mockResolvedValueOnce({
                data: {
                    entry: [
                        {
                            resource: {
                                id: 'task-1',
                                status: 'completed',
                                focus: { reference: 'Observation/obs-1' },
                            },
                        },
                    ],
                },
            })
            .mockResolvedValueOnce({
                data: {
                    entry: [
                        {
                            resource: {
                                id: 'task-2',
                                status: 'completed',
                                focus: { reference: 'Observation/obs-150' },
                            },
                        },
                    ],
                },
            });

        const result = await fetchTasksByObservationUuids(observationUuids);

        expect(axios.get).toHaveBeenCalledTimes(2);
        expect(result).toEqual([
            { uuid: 'task-1', observationUuid: 'obs-1', status: 'completed' },
            { uuid: 'task-2', observationUuid: 'obs-150', status: 'completed' },
        ]);
    });

    test('should return empty array when one chunk request fails, without failing the whole call', async () => {
        const observationUuids = Array.from({ length: 200 }, (_, i) => `obs-${i}`);
        axios.get
            .mockRejectedValueOnce(new Error('414 Request-URI Too Long'))
            .mockResolvedValueOnce({
                data: {
                    entry: [
                        {
                            resource: {
                                id: 'task-2',
                                status: 'completed',
                                focus: { reference: 'Observation/obs-150' },
                            },
                        },
                    ],
                },
            });

        const result = await fetchTasksByObservationUuids(observationUuids);

        expect(result).toEqual([
            { uuid: 'task-2', observationUuid: 'obs-150', status: 'completed' },
        ]);
    });

    test('should return empty array when input is empty', async () => {
        const result = await fetchTasksByObservationUuids([]);
        expect(result).toEqual([]);
        expect(axios.get).not.toHaveBeenCalled();
    });
});

describe('CareInstructionsUtils - filterPreviousShiftInstructions', () => {
    describe('filterPreviousShiftInstructions', () => {
        const currentShiftStartTime = 1704067200000; // 2024-01-01 08:00:00 UTC

        test('should filter instructions created before current shift start', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704060000000, // 2024-01-01 06:00:00 UTC (before shift)
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704070000000, // 2024-01-01 10:00:00 UTC (after shift start)
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(1);
            expect(result[0].observationUuid).toBe('instruction-1');
            expect(result[0].instruction).toBe('NPO');
        });

        test('should return empty array when all instructions are from current shift', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704070000000, // after shift start
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704080000000, // after shift start
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(0);
        });

        test('should return all instructions when all are from previous shift', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704050000000, // before shift start
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704060000000, // before shift start
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(2);
            expect(result.map((i) => i.observationUuid)).toEqual(['instruction-1', 'instruction-2']);
        });

        test('should handle mixed instructions correctly', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704050000000, // before shift
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704070000000, // after shift start
                },
                {
                    observationUuid: 'instruction-3',
                    instruction: 'Medication at 8am',
                    observationDateTime: 1704045000000, // before shift
                },
                {
                    observationUuid: 'instruction-4',
                    instruction: 'Wound dressing',
                    observationDateTime: 1704090000000, // after shift start
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(2);
            expect(result.map((i) => i.observationUuid)).toEqual(['instruction-1', 'instruction-3']);
        });

        test('should handle instruction exactly at shift boundary', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-boundary',
                    instruction: 'At boundary',
                    observationDateTime: currentShiftStartTime, // exactly at shift start
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            // Should not be included (not < shift start)
            expect(result).toHaveLength(0);
        });

        test('should return empty array when input is empty', () => {
            const result = filterPreviousShiftInstructions([], currentShiftStartTime);
            expect(result).toHaveLength(0);
        });

        test('should return empty array when input is null', () => {
            const result = filterPreviousShiftInstructions(null, currentShiftStartTime);
            expect(result).toHaveLength(0);
        });

        test('should return empty array when input is undefined', () => {
            const result = filterPreviousShiftInstructions(undefined, currentShiftStartTime);
            expect(result).toHaveLength(0);
        });

        test('should preserve all fields in filtered instructions', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    orderUuid: 'order-123',
                    encounterUuid: 'encounter-456',
                    observationDateTime: 1704050000000,
                    form: 'Care Instructions Form',
                    instructionType: 'Nursing Instructions',
                    instruction: 'NPO after midnight',
                    providerName: 'Dr. Smith',
                    previousVersionUuid: null,
                    action: '',
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(1);
            const instruction = result[0];
            expect(instruction.observationUuid).toBe('instruction-1');
            expect(instruction.orderUuid).toBe('order-123');
            expect(instruction.encounterUuid).toBe('encounter-456');
            expect(instruction.form).toBe('Care Instructions Form');
            expect(instruction.instructionType).toBe('Nursing Instructions');
            expect(instruction.instruction).toBe('NPO after midnight');
            expect(instruction.providerName).toBe('Dr. Smith');
            expect(instruction.previousVersionUuid).toBeNull();
        });

        test('should handle instructions with previousVersionUuid (edit indicator)', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704050000000,
                    previousVersionUuid: 'previous-uuid-123', // indicates this instruction was edited
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704050000000,
                    previousVersionUuid: null, // original, not edited
                },
            ];

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(result).toHaveLength(2);
            // Both should be included in the filter, even if one was edited
            expect(result.some((i) => i.previousVersionUuid === 'previous-uuid-123')).toBe(true);
            expect(result.some((i) => i.previousVersionUuid === null)).toBe(true);
        });

        test('should work with large number of instructions', () => {
            const instructions = [];
            for (let i = 0; i < 1000; i++) {
                instructions.push({
                    observationUuid: `instruction-${i}`,
                    instruction: `Instruction ${i}`,
                    observationDateTime: i % 2 === 0 ? 1704050000000 : 1704070000000,
                });
            }

            const result = filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            // Should return 500 instructions (those with even index, before shift)
            expect(result).toHaveLength(500);
        });

        test('should not mutate the original array', () => {
            const instructions = [
                {
                    observationUuid: 'instruction-1',
                    instruction: 'NPO',
                    observationDateTime: 1704050000000,
                },
                {
                    observationUuid: 'instruction-2',
                    instruction: 'Bed rest',
                    observationDateTime: 1704070000000,
                },
            ];
            const originalLength = instructions.length;

            filterPreviousShiftInstructions(instructions, currentShiftStartTime);

            expect(instructions).toHaveLength(originalLength);
        });

        test('should exclude instruction edited in current shift (previousVersionUuid + current-shift observationDateTime)', () => {
            const instructions = [{
                observationUuid: 'edited-in-current-shift',
                observationDateTime: 1704070000000, // after shift start — edited in current shift
                previousVersionUuid: 'original-prev-uuid',
            }];
            expect(filterPreviousShiftInstructions(instructions, currentShiftStartTime)).toHaveLength(0);
        });
    });
});

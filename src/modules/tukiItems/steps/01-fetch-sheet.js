const { TUKI_SHEET_ID, TUKI_SHEET_NAME, TUKI_SHEET_FILE } = require('../../../config/env');
const { writeJsonAtomic, formatDuration } = require('../../../core/transform');
const { fetchTukiSheetRows } = require('../tuki-client');

async function stepFetchSheet({
                                  outputFile,
                                  sheetId = TUKI_SHEET_ID,
                                  sheetName = TUKI_SHEET_NAME,
                                  sheetFile = TUKI_SHEET_FILE,
                                  log,
                              } = {}) {
    const startedAt = performance.now();
    log?.step?.(1, `Tải dữ liệu kho Tuki từ sheet "${sheetName || 'TONGHOP'}"`);

    const sheetData = await fetchTukiSheetRows({
        sheetId,
        sheetName,
        sheetFile,
        logger: log,
    });

    const payload = {
        fetchedAt: new Date().toISOString(),
        sourceType: sheetData.sourceType,
        sourceLocation: sheetData.sourceLocation,
        sheetName: sheetData.sheetName,
        headers: sheetData.headers,
        totalRawRows: sheetData.totalRawRows,
        nonEmptyRows: sheetData.rows.length,
        rows: sheetData.rows,
    };

    if (outputFile) {
        writeJsonAtomic(outputFile, payload);
        log?.dim?.(`Đã lưu dữ liệu sheet thô tại: ${outputFile}`);
    }

    const elapsed = formatDuration(performance.now() - startedAt);
    log?.success?.(
        `Hoàn tất Bước 1 [${sheetData.sourceType}]: ${sheetData.rows.length} dòng có dữ liệu trên tab "${sheetData.sheetName}" [${elapsed}]`
    );

    return payload;
}

module.exports = {
    stepFetchSheet,
    fetchTukiSheet: stepFetchSheet,
};
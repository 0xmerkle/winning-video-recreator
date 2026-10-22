export interface Logger {
    info(msg: string, data?: Record<string, unknown>): void;
    warn(msg: string, data?: Record<string, unknown>): void;
    error(msg: string, data?: Record<string, unknown>): void;
}

const SECRET_PATTERN = /(apify_api_[A-Za-z0-9]+|sk-ant-[A-Za-z0-9_-]+|tlk_[A-Za-z0-9]+|Key [A-Za-z0-9_-]+:[A-Za-z0-9_-]+)/g;

function redact(text: string): string {
    return text.replace(SECRET_PATTERN, '[redacted]');
}

function fmt(level: string, msg: string, data?: Record<string, unknown>): string {
    const time = new Date().toISOString().slice(11, 19);
    const tail = data && Object.keys(data).length ? ` ${JSON.stringify(data)}` : '';
    return redact(`${time} ${level} ${msg}${tail}`);
}

export const consoleLogger: Logger = {
    info: (m, d) => console.log(fmt('INFO ', m, d)),
    warn: (m, d) => console.warn(fmt('WARN ', m, d)),
    error: (m, d) => console.error(fmt('ERROR', m, d)),
};

export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

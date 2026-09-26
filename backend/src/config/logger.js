import pino from 'pino';

const isDev = process.env.NODE_ENV === 'development';

const options = {
  level: process.env.LOG_LEVEL || (isDev ? 'debug' : 'info'),

  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.body.password',
      'req.body.currentPassword',
      'req.body.newPassword',
      'req.body.token',
      'req.body.accessToken',
      'req.body.refreshToken',
      'req.body.secret',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.secret',
    ],
    censor: '[redacted]',
  },
};

if (isDev) {
  options.transport = {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'SYS:HH:MM:ss',
      ignore: 'pid,hostname',
    },
  };
}

const logger = pino(options);

export default logger;

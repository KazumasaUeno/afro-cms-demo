# no RUN steps => arm64 image builds without emulation. Node 22 Lambda base (AL2023).
FROM --platform=linux/arm64 public.ecr.aws/lambda/nodejs:22
COPY package.json handler.mjs ${LAMBDA_TASK_ROOT}/
COPY node_modules ${LAMBDA_TASK_ROOT}/node_modules
CMD ["handler.handler"]

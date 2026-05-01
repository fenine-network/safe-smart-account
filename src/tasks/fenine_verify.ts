import axios from "axios";
import qs from "qs";
import { defaultAbiCoder, ParamType } from "@ethersproject/abi";
import { task, types } from "hardhat/config";

const FENINE_EXPLORER_API_URL = "https://explorer.fene.app/api";
const FENINE_EXPLORER_URL = "https://explorer.fene.app";

const licenseTypes: Record<string, number> = {
    None: 1,
    UNLICENSED: 2,
    MIT: 3,
    "GPL-2.0": 4,
    "GPL-2.0-only": 4,
    "GPL-3.0": 5,
    "GPL-3.0-only": 5,
    "LGPL-2.1": 6,
    "LGPL-2.1-only": 6,
    "LGPL-3.0": 7,
    "LGPL-3.0-only": 7,
    "BSD-2-Clause": 8,
    "BSD-3-Clause": 9,
    "MPL-2.0": 10,
    "OSL-3.0": 11,
    "Apache-2.0": 12,
    "AGPL-3.0": 13,
};

const extractLicense = (source: string): string | undefined => {
    const match = source.match(/\/\/\s*SPDX-License-Identifier:\s*(\S+)/);
    return match?.[1];
};

const sleep = async (ms: number): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, ms));
};

task("fenine-verify", "Submit deployed contract source code to the Fenine explorer")
    .addOptionalParam("apiKey", "Fenine explorer API key", "", types.string)
    .addOptionalParam("license", "SPDX license", "LGPL-3.0", types.string)
    .addFlag("forceLicense", "force the use of the license specified by --license option")
    .addFlag("sleep", "sleep 500ms between each verification")
    .setAction(async (args, hre) => {
        const chainId = await hre.getChainId();
        if (chainId !== "920") {
            throw new Error(`fenine-verify only supports Fenine chainId 920. Current chainId: ${chainId}`);
        }

        const apiKey = args.apiKey || "";
        const deployments = await hre.deployments.all();

        for (const name of Object.keys(deployments)) {
            const deployment = deployments[name];
            const { address, metadata: metadataString } = deployment;

            const abiResponse = await axios.get(FENINE_EXPLORER_API_URL, {
                params: {
                    module: "contract",
                    action: "getabi",
                    address,
                    apikey: apiKey,
                },
            });

            if (abiResponse.data?.status !== "0") {
                try {
                    const contractABI = JSON.parse(abiResponse.data.result);
                    if (contractABI && contractABI !== "") {
                        console.log(`already verified: ${name} (${address}), skipping.`);
                        continue;
                    }
                } catch (error) {
                    console.log(error);
                    continue;
                }
            }

            if (!metadataString) {
                console.log(`Contract ${name} was deployed without saving metadata. Cannot submit, skipping.`);
                continue;
            }

            const metadata = JSON.parse(metadataString);
            const compilationTarget = metadata.settings?.compilationTarget;
            const contractFilepath = compilationTarget ? Object.keys(compilationTarget)[0] : undefined;
            const contractName = contractFilepath ? compilationTarget[contractFilepath] : undefined;

            if (!contractFilepath || !contractName) {
                console.log(`Failed to extract contract fully qualified name for ${name}. Skipping.`);
                continue;
            }

            const contractNamePath = `${contractFilepath}:${contractName}`;
            const sourceLicense = extractLicense(metadata.sources[contractFilepath].content);
            let license = args.license as string;
            if (sourceLicense && (!license || !args.forceLicense)) {
                license = sourceLicense;
            }

            const licenseType = licenseTypes[license];
            if (!licenseType) {
                console.log(`license "${license}" is not supported by Etherscan-compatible verification. Skipping ${name}.`);
                continue;
            }

            const settings = { ...metadata.settings };
            delete settings.compilationTarget;
            const sources: Record<string, { content: string }> = {};
            for (const [sourcePath, source] of Object.entries<any>(metadata.sources)) {
                sources[sourcePath] = { content: source.content };
            }

            const solcInput = {
                language: metadata.language,
                settings,
                sources,
            };

            if (deployment.libraries) {
                solcInput.settings.libraries = solcInput.settings.libraries || {};
                for (const libraryName of Object.keys(deployment.libraries)) {
                    solcInput.settings.libraries[contractNamePath] = solcInput.settings.libraries[contractNamePath] || {};
                    solcInput.settings.libraries[contractNamePath][libraryName] = deployment.libraries[libraryName];
                }
            }

            let constructorArguements: string | undefined;
            if (deployment.args) {
                const constructor = deployment.abi.find((value: any) => value.type === "constructor") as
                    | { inputs: ParamType[] }
                    | undefined;
                if (constructor) {
                    constructorArguements = defaultAbiCoder.encode(constructor.inputs, deployment.args).slice(2);
                }
            }

            console.log(`verifying ${name} (${address}) ...`);
            const submissionResponse = await axios.request({
                url: FENINE_EXPLORER_API_URL,
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                data: qs.stringify({
                    apikey: apiKey,
                    module: "contract",
                    action: "verifysourcecode",
                    contractaddress: address,
                    sourceCode: JSON.stringify(solcInput),
                    codeformat: "solidity-standard-json-input",
                    contractname: contractNamePath,
                    compilerversion: `v${metadata.compiler.version}`,
                    constructorArguements,
                    licenseType,
                }),
            });

            const submissionData = submissionResponse.data;
            if (submissionData.status !== "1") {
                console.log(`contract ${name} failed to submit: "${submissionData.message}" : "${submissionData.result}"`);
                continue;
            }

            console.log("waiting for result...");
            let result: string | undefined;
            while (!result) {
                await sleep(10_000);
                const statusResponse = await axios.get(FENINE_EXPLORER_API_URL, {
                    params: {
                        apikey: apiKey,
                        guid: submissionData.result,
                        module: "contract",
                        action: "checkverifystatus",
                    },
                });
                const statusData = statusResponse.data;
                if (statusData.status === "1") {
                    result = "success";
                } else if (statusData.result !== "Pending in queue") {
                    console.log(`Failed to verify contract ${name}: ${statusData.message}, ${statusData.result}`);
                    result = "failure";
                }
            }

            if (result === "success") {
                console.log(`=> contract ${name} is now verified`);
                console.log(`${FENINE_EXPLORER_URL}/address/${address}#code`);
            }

            if (args.sleep) {
                await sleep(500);
            }
        }
    });

export {};

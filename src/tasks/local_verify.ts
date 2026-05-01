import "hardhat-deploy";
import "@nomiclabs/hardhat-ethers";
import { task } from "hardhat/config";
import { loadSolc } from "../utils/solc";

const normalizeBytecode = (bytecode: string, immutableReferences: Record<string, Array<{ start: number, length: number }>> = {}): string => {
    let normalized = bytecode.startsWith("0x") ? bytecode.slice(2) : bytecode
    for (const references of Object.values(immutableReferences)) {
        for (const reference of references) {
            const start = reference.start * 2
            const length = reference.length * 2
            normalized = `${normalized.slice(0, start)}${"0".repeat(length)}${normalized.slice(start + length)}`
        }
    }
    return `0x${normalized}`
}

task("local-verify", "Verifies that the local deployment files correspond to the on chain code")
    .setAction(async (_, hre) => {
        const allowedSourceKey = ['keccak256', 'content']
        const deployedContracts = await hre.deployments.all()
        for (const contract of Object.keys(deployedContracts)) {
            const deployment = await hre.deployments.get(contract)
            const meta = JSON.parse(deployment.metadata!!)
            const solcjs = await loadSolc(meta.compiler.version)
            delete meta.compiler
            delete meta.output
            delete meta.version
            const sources = Object.values<any>(meta.sources)
            for (const source of sources) {
                for (const key of Object.keys(source)) {
                    if (allowedSourceKey.indexOf(key) < 0) 
                        delete source[key]
                }
            }
            meta.settings.outputSelection = {}
            const targets = Object.entries(meta.settings.compilationTarget)
            for (const [key, value] of targets) {
                meta.settings.outputSelection[key] = {}
                meta.settings.outputSelection[key][value as string] = [
                    'evm.bytecode',
                    'evm.deployedBytecode',
                    'metadata'
                ];
            }
            delete meta.settings.compilationTarget
            const compiled = solcjs.compile(JSON.stringify(meta));
            const output = JSON.parse(compiled);
            for (const [key, value] of targets) {
                const compiledContract = output.contracts[key][value as string];
                const onChainCode = await hre.ethers.provider.getCode(deployment.address)
                const immutableReferences = compiledContract.evm.deployedBytecode.immutableReferences
                const onchainBytecodeHash = hre.ethers.utils.keccak256(normalizeBytecode(onChainCode, immutableReferences))
                const localBytecodeHash = hre.ethers.utils.keccak256(normalizeBytecode(compiledContract.evm.deployedBytecode.object, immutableReferences))
                const verifySuccess = onchainBytecodeHash === localBytecodeHash ? "SUCCESS" : "FAILURE"
                console.log(`Verification status for ${value}: ${verifySuccess}`)
            }
        }
    });

export { }

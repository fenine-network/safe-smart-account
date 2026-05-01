import "hardhat-deploy";
import "@nomiclabs/hardhat-ethers";
import { task } from "hardhat/config";

task("deploy-contracts", "Deploys and verifies Safe contracts")
    .setAction(async (_, hre) => {
        await hre.run("deploy")
        await hre.run("local-verify")
        if (hre.network.name === "fenine") {
            await hre.run("fenine-verify", { forceLicense: true, license: 'LGPL-3.0' })
        } else {
            await hre.run("etherscan-verify", { forceLicense: true, license: 'LGPL-3.0'})
        }
    });

export { }
